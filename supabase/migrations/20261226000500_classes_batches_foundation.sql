-- Phase 05B.1 — Sessions, Classes and Batches Foundation
-- Numbered 20261226000500 to leave 20261224000400 reserved for PR #10 (account settings).
-- Additive, non-destructive transition preserving existing session IDs, batch IDs,
-- student records, student_id numbering, and active subscription limits.
-- Does NOT modify student profile fields, photos, enrollment events, bulk import, or billing.

-- ---------------------------------------------------------------------------
-- 1. Pure helpers (IMMUTABLE, safe for CHECK constraints & expression indexes)
-- ---------------------------------------------------------------------------
create function fee_private.normalize_label(input text) returns text
language sql immutable strict set search_path = '' as $$
  select lower(regexp_replace(btrim(input), '\s+', ' ', 'g'))
$$;

create function fee_private.valid_weekdays(d text[]) returns boolean
language sql immutable set search_path = '' as $$
  select d is null or (
    cardinality(d) between 1 and 7
    and array_position(d, null) is null
    and d <@ array['Mon','Tue','Wed','Thu','Fri','Sat','Sun']::text[]
    and cardinality(d) = (select count(distinct x) from unnest(d) as x)
  )
$$;

revoke all on function fee_private.normalize_label(text) from public, anon, authenticated, service_role;
revoke all on function fee_private.valid_weekdays(text[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Preflight compatibility guards (fail loudly instead of renaming/merging)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.academic_sessions
    where length(btrim(name)) < 2 or length(btrim(name)) > 80
  ) then
    raise exception 'Preflight failed: academic_sessions contains names outside 2..80 trimmed characters';
  end if;

  if exists (
    select 1 from public.batches
    where length(btrim(name)) < 2 or length(btrim(name)) > 60
  ) then
    raise exception 'Preflight failed: batches contains names outside 2..60 trimmed characters';
  end if;

  if exists (
    select 1 from public.academic_sessions
    group by institute_id, fee_private.normalize_label(name)
    having count(*) > 1
  ) then
    raise exception 'Preflight failed: duplicate normalized academic_sessions names exist within an institute';
  end if;

  if exists (
    select 1 from public.batches
    group by institute_id, session_id, fee_private.normalize_label(name)
    having count(*) > 1
  ) then
    raise exception 'Preflight failed: duplicate normalized batch names exist within an institute session; resolve mapping before backfill';
  end if;

  if exists (
    select 1 from public.students
    group by institute_id, lower(student_id)
    having count(*) > 1
  ) then
    raise exception 'Preflight failed: case-insensitive student_id collision exists';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Academic sessions: dated + ongoing, lifecycle status, normalized unique
-- ---------------------------------------------------------------------------
alter table public.academic_sessions
  add column kind text not null default 'dated' check (kind in ('dated', 'ongoing')),
  add column status text not null default 'active' check (status in ('active', 'archived')),
  add column archived_at timestamptz,
  add column created_at timestamptz not null default now(),
  add column updated_at timestamptz not null default now(),
  alter column starts_on drop not null,
  alter column ends_on drop not null,
  add constraint academic_sessions_name_len check (length(btrim(name)) between 2 and 80),
  add constraint academic_sessions_dates_valid check (
    (kind = 'ongoing' and starts_on is null and ends_on is null)
    or (kind = 'dated' and starts_on is not null and ends_on is not null and ends_on >= starts_on)
  ),
  add constraint academic_sessions_archive_state check ((status = 'archived') = (archived_at is not null));

create unique index academic_sessions_unique_name
  on public.academic_sessions (institute_id, fee_private.normalize_label(name));

-- ---------------------------------------------------------------------------
-- 4. Classes table: tenant + session scoped, optional preview fee in integer paise
-- ---------------------------------------------------------------------------
create table public.classes (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  session_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 80),
  description text check (description is null or length(description) <= 240),
  monthly_fee_paise integer check (monthly_fee_paise is null or monthly_fee_paise >= 0),
  status text not null default 'active' check (status in ('active', 'archived')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (institute_id, id),
  unique (institute_id, session_id, id),
  foreign key (institute_id, session_id) references public.academic_sessions (institute_id, id),
  check ((status = 'archived') = (archived_at is not null))
);

create unique index classes_unique_name
  on public.classes (institute_id, session_id, fee_private.normalize_label(name));
create index classes_by_session
  on public.classes (institute_id, session_id, status);

alter table public.classes enable row level security;
revoke all on public.classes from public, anon, authenticated, service_role;
grant select on public.classes to authenticated;
create policy read_member on public.classes for select to authenticated
  using (fee_private.member(institute_id));

-- ---------------------------------------------------------------------------
-- 5. Batches: additive columns, reviewed General class backfill, composite FK
-- ---------------------------------------------------------------------------
alter table public.batches
  add column class_id uuid,
  add column is_default boolean not null default false,
  add column days text[] check (fee_private.valid_weekdays(days)),
  add column start_time time,
  add column end_time time,
  add column capacity integer check (capacity is null or capacity > 0),
  add column monthly_fee_paise integer check (monthly_fee_paise is null or monthly_fee_paise >= 0),
  add column status text not null default 'active' check (status in ('active', 'archived')),
  add column archived_at timestamptz,
  add column created_at timestamptz not null default now(),
  add column updated_at timestamptz not null default now(),
  add constraint batches_name_len check (length(btrim(name)) between 2 and 60),
  add constraint batches_times_valid check (
    (start_time is null and end_time is null)
    or (start_time is not null and end_time is not null and end_time > start_time)
  ),
  add constraint batches_archive_state check ((status = 'archived') = (archived_at is not null));

-- Backfill one General class per populated (institute_id, session_id).
-- Preserves all existing batch IDs and student references untouched.
-- Does NOT fabricate student enrollment history or movement dates.
insert into public.classes (institute_id, session_id, name, status)
select distinct b.institute_id, b.session_id, 'General', 'active'
from public.batches b
on conflict do nothing;

update public.batches b
set class_id = c.id
from public.classes c
where c.institute_id = b.institute_id
  and c.session_id = b.session_id
  and fee_private.normalize_label(c.name) = 'general'
  and b.class_id is null;

-- Only mark is_default when a backfilled session has exactly one batch.
update public.batches b
set is_default = true
from (
  select institute_id, class_id
  from public.batches
  group by institute_id, class_id
  having count(*) = 1
) single_batch
where b.institute_id = single_batch.institute_id
  and b.class_id = single_batch.class_id;

do $$
begin
  if exists (select 1 from public.batches where class_id is null) then
    raise exception 'Backfill failed: batches rows remain without class_id';
  end if;
end $$;

alter table public.batches
  alter column class_id set not null,
  add constraint batches_class_fk
    foreign key (institute_id, session_id, class_id)
    references public.classes (institute_id, session_id, id);

create unique index batches_unique_name
  on public.batches (institute_id, session_id, class_id, fee_private.normalize_label(name));
create unique index batches_one_active_default
  on public.batches (institute_id, class_id)
  where is_default and status = 'active';
create index batches_by_class
  on public.batches (institute_id, class_id, status);
create index students_active_by_batch
  on public.students (institute_id, batch_id)
  where active;

-- ---------------------------------------------------------------------------
-- 6. Timestamps, immutability guards, and non-PII audit snapshots
-- ---------------------------------------------------------------------------
create function fee_private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function fee_private.touch_updated_at() from public, anon, authenticated, service_role;

create trigger session_timestamp before update on public.academic_sessions
  for each row execute function fee_private.touch_updated_at();
create trigger class_timestamp before update on public.classes
  for each row execute function fee_private.touch_updated_at();
create trigger batch_timestamp before update on public.batches
  for each row execute function fee_private.touch_updated_at();

-- Prevent parent reassignment even for privileged roles.
create function fee_private.immutable_parent_links() returns trigger
language plpgsql set search_path = '' as $$
declare
  before_row jsonb := to_jsonb(old);
  after_row jsonb := to_jsonb(new);
begin
  if (after_row->>'institute_id') is distinct from (before_row->>'institute_id') then
    raise exception 'Tenant key is immutable' using errcode = '23514';
  end if;
  if tg_table_name in ('classes', 'batches')
     and (after_row->>'session_id') is distinct from (before_row->>'session_id') then
    raise exception 'Parent session cannot be changed' using errcode = '23514';
  end if;
  if tg_table_name = 'batches'
     and (after_row->>'class_id') is distinct from (before_row->>'class_id') then
    raise exception 'Parent class cannot be changed' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function fee_private.immutable_parent_links() from public, anon, authenticated, service_role;

create trigger session_immutable_tenant before update on public.academic_sessions
  for each row execute function fee_private.immutable_parent_links();
create trigger class_immutable_parent before update on public.classes
  for each row execute function fee_private.immutable_parent_links();
create trigger batch_immutable_parent before update on public.batches
  for each row execute function fee_private.immutable_parent_links();

-- Extend non-PII operational audit snapshots to cover academic hierarchy & batch_id.
-- Student/guardian names, mobiles, descriptions, and addresses are never recorded.
create or replace function fee_private.record_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := to_jsonb(old);
  after_row jsonb := to_jsonb(new);
  target uuid := coalesce(after_row->>'id', after_row->>'user_id', after_row->>'institute_id')::uuid;
  prev_state text;
  next_state text;
begin
  if tg_table_name in ('academic_sessions', 'classes', 'batches') then
    prev_state := case when tg_op = 'INSERT' then null else
      jsonb_strip_nulls(jsonb_build_object(
        'status', before_row->'status',
        'kind', before_row->'kind',
        'capacity', before_row->'capacity',
        'is_default', before_row->'is_default',
        'monthly_fee_paise', before_row->'monthly_fee_paise'
      ))::text end;
    next_state := jsonb_strip_nulls(jsonb_build_object(
      'status', after_row->'status',
      'kind', after_row->'kind',
      'capacity', after_row->'capacity',
      'is_default', after_row->'is_default',
      'monthly_fee_paise', after_row->'monthly_fee_paise'
    ))::text;
  else
    prev_state := concat_ws('/',
      before_row->>'role', before_row->>'status', before_row->>'plan_code',
      before_row->>'active', before_row->>'batch_id');
    next_state := concat_ws('/',
      after_row->>'role', after_row->>'status', after_row->>'plan_code',
      after_row->>'active', after_row->>'batch_id');
  end if;

  insert into public.audit_logs(institute_id, actor_id, entity, record_id, operation, previous_state, new_state)
  values (coalesce((after_row->>'institute_id')::uuid, target), auth.uid(), tg_table_name, target, tg_op,
    prev_state, next_state);
  return new;
end $$;
revoke all on function fee_private.record_change() from public, anon, authenticated, service_role;

create trigger history after insert or update on public.classes
  for each row execute function fee_private.record_change();

-- ---------------------------------------------------------------------------
-- 7. Canonical lock order & student guard triggers (compatible with existing
--    student admission flows; eliminates student_numbers <-> subscription inversion)
--
--    Strict lock order across ALL writes:
--      1. public.institute_subscriptions (FOR UPDATE)
--      2. public.academic_sessions       (FOR SHARE / FOR UPDATE)
--      3. public.classes                 (FOR SHARE / FOR UPDATE, ORDER BY id)
--      4. public.batches                 (FOR UPDATE, ORDER BY id)
--      5. public.students                (FOR UPDATE, ORDER BY id)
--      6. fee_private.student_numbers    (FOR UPDATE — inside assign_student_id ONLY)
-- ---------------------------------------------------------------------------
create function fee_private.guard_student_enrollment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.batches;
  v_class public.classes;
  v_session public.academic_sessions;
  v_check_dest boolean;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  -- BEFORE triggers run before RLS. Let unauthorized or expired callers fall through
  -- to RLS rejection without acquiring row locks.
  if current_setting('role') = 'authenticated' then
    if not fee_private.member(new.institute_id) or not fee_private.current_term(new.institute_id) then
      return new;
    end if;
    -- Non-admin updates are denied by RLS; avoid locking on unauthorized UPDATEs.
    if tg_op = 'UPDATE' and not fee_private.member(new.institute_id, true) then
      return new;
    end if;
  end if;

  v_check_dest := new.active and (
    tg_op = 'INSERT'
    or not old.active
    or new.batch_id is distinct from old.batch_id
    or new.institute_id is distinct from old.institute_id
  );

  -- Step 1: serialize per-institute writes BEFORE assign_student_id touches student_numbers.
  if new.active or v_check_dest then
    perform 1 from public.institute_subscriptions
      where institute_id = new.institute_id
      for update;
  end if;

  if not v_check_dest then
    return new;
  end if;

  -- Confirm batch belongs to tenant; if not, let the composite FK raise 23503.
  select * into v_batch from public.batches
    where institute_id = new.institute_id and id = new.batch_id;
  if not found then
    return new;
  end if;

  -- Step 2: lock session.
  select * into v_session from public.academic_sessions
    where institute_id = new.institute_id and id = v_batch.session_id
    for share;

  -- Step 3: lock class.
  select * into v_class from public.classes
    where institute_id = new.institute_id
      and session_id = v_batch.session_id
      and id = v_batch.class_id
    for share;

  -- Step 4: lock affected batch(es) in deterministic id ASC order.
  if tg_op = 'UPDATE' and old.institute_id = new.institute_id and old.batch_id is distinct from new.batch_id then
    perform 1 from public.batches
      where institute_id = new.institute_id and id in (old.batch_id, new.batch_id)
      order by id
      for update;
  else
    perform 1 from public.batches
      where institute_id = new.institute_id and id = new.batch_id
      for update;
  end if;

  -- Re-read locked statuses so concurrent archive cannot slip past.
  select * into v_batch from public.batches
    where institute_id = new.institute_id and id = new.batch_id;
  if v_session.status <> 'active' then
    raise exception 'Admissions are closed for archived session' using errcode = '23514';
  end if;
  if v_session.kind = 'dated' and v_session.starts_on > v_today then
    raise exception 'Admissions are closed until session starts' using errcode = '23514';
  end if;
  if v_class.status <> 'active' then
    raise exception 'Admissions are closed for archived class' using errcode = '23514';
  end if;
  if v_batch.status <> 'active' then
    raise exception 'Admissions are closed for archived batch' using errcode = '23514';
  end if;

  return new;
end $$;
revoke all on function fee_private.guard_student_enrollment() from public, anon, authenticated, service_role;

-- Name starts with '01_' so it always fires BEFORE 'assign_student_id' (alphabetical order).
create trigger "01_guard_student_enrollment"
  before insert or update of active, batch_id, institute_id on public.students
  for each row execute function fee_private.guard_student_enrollment();

-- Enforce batch seat capacity in AFTER trigger so multi-row INSERTs see all rows in the statement.
create function fee_private.enforce_batch_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_cap integer;
  v_count bigint;
begin
  select capacity into v_cap from public.batches
    where institute_id = new.institute_id and id = new.batch_id;
  if v_cap is null then
    return new;
  end if;

  select count(*) into v_count from public.students
    where institute_id = new.institute_id and batch_id = new.batch_id and active;
  if v_count > v_cap then
    raise exception 'Batch capacity exceeded' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function fee_private.enforce_batch_capacity() from public, anon, authenticated, service_role;

create trigger batch_capacity
  after insert or update of active, batch_id, institute_id on public.students
  for each row when (new.active) execute function fee_private.enforce_batch_capacity();

-- ---------------------------------------------------------------------------
-- 8. Revoke direct authenticated writes on sessions & batches (use RPCs below).
--    Keep direct SELECT under RLS and keep existing student grants intact for 05B.1.
-- ---------------------------------------------------------------------------
revoke insert, update on public.academic_sessions from authenticated;
revoke insert, update on public.batches from authenticated;
drop policy add_admin on public.academic_sessions;
drop policy edit_admin on public.academic_sessions;
drop policy add_admin on public.batches;
drop policy edit_admin on public.batches;

-- Helper verifying active admin + active subscription term, then locking step 1.
create function fee_private.lock_admin_tenant(p_institute_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_institute_id is null or not fee_private.member(p_institute_id, true) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if not fee_private.current_term(p_institute_id) then
    raise exception 'Active subscription term required' using errcode = '42501';
  end if;
  perform 1 from public.institute_subscriptions
    where institute_id = p_institute_id
    for update;
  if not found then
    raise exception 'Missing subscription' using errcode = '23514';
  end if;
end $$;
revoke all on function fee_private.lock_admin_tenant(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Transactional Admin Management RPCs (sessions, classes, batches)
-- ---------------------------------------------------------------------------
create function public.create_session(
  p_institute_id uuid,
  p_name text,
  p_kind text default 'dated',
  p_starts_on date default null,
  p_ends_on date default null
) returns public.academic_sessions
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_sessions;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  insert into public.academic_sessions (institute_id, name, kind, starts_on, ends_on, status)
  values (p_institute_id, btrim(p_name), p_kind, p_starts_on, p_ends_on, 'active')
  returning * into v_row;
  return v_row;
end $$;

create function public.update_session(
  p_institute_id uuid,
  p_session_id uuid,
  p_name text,
  p_kind text,
  p_starts_on date,
  p_ends_on date
) returns public.academic_sessions
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_sessions;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_row from public.academic_sessions
    where institute_id = p_institute_id and id = p_session_id
    for update;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if p_kind = 'dated'
     and p_starts_on > (now() at time zone 'Asia/Kolkata')::date
     and exists (
       select 1 from public.batches b
       join public.students s on s.institute_id = b.institute_id and s.batch_id = b.id
       where b.institute_id = p_institute_id and b.session_id = p_session_id and s.active
     ) then
    raise exception 'Cannot move session start date into the future while active students are enrolled'
      using errcode = '23514';
  end if;
  update public.academic_sessions
  set name = btrim(p_name), kind = p_kind, starts_on = p_starts_on, ends_on = p_ends_on
  where institute_id = p_institute_id and id = p_session_id
  returning * into v_row;
  return v_row;
end $$;

create function public.set_session_status(
  p_institute_id uuid,
  p_session_id uuid,
  p_status text
) returns public.academic_sessions
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_sessions;
begin
  if p_status not in ('active', 'archived') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_row from public.academic_sessions
    where institute_id = p_institute_id and id = p_session_id
    for update;
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if p_status = 'archived' and exists (
    select 1 from public.batches b
    join public.students s on s.institute_id = b.institute_id and s.batch_id = b.id
    where b.institute_id = p_institute_id and b.session_id = p_session_id and s.active
  ) then
    raise exception 'Cannot archive session with active students' using errcode = '23514';
  end if;
  -- Restoring a session never automatically reopens archived child classes or batches.
  update public.academic_sessions
  set status = p_status,
      archived_at = case when p_status = 'archived' then coalesce(archived_at, clock_timestamp()) else null end
  where institute_id = p_institute_id and id = p_session_id
  returning * into v_row;
  return v_row;
end $$;

create function public.create_class(
  p_institute_id uuid,
  p_session_id uuid,
  p_name text,
  p_description text default null,
  p_monthly_fee_paise integer default null,
  p_auto_create_batch boolean default true,
  p_default_batch_name text default 'Main batch'
) returns public.classes
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.academic_sessions;
  v_class public.classes;
  v_batch_name text;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_session from public.academic_sessions
    where institute_id = p_institute_id and id = p_session_id
    for share;
  if not found then
    raise exception 'Session not found' using errcode = '23503';
  end if;
  if v_session.status <> 'active' then
    raise exception 'Cannot create class under archived session' using errcode = '23514';
  end if;

  insert into public.classes (institute_id, session_id, name, description, monthly_fee_paise, status)
  values (p_institute_id, p_session_id, btrim(p_name), nullif(btrim(p_description), ''), p_monthly_fee_paise, 'active')
  returning * into v_class;

  if coalesce(p_auto_create_batch, false) then
    v_batch_name := coalesce(nullif(btrim(p_default_batch_name), ''), 'Main batch');
    insert into public.batches (institute_id, session_id, class_id, name, is_default, status)
    values (p_institute_id, p_session_id, v_class.id, v_batch_name, true, 'active');
  end if;
  return v_class;
end $$;

create function public.update_class(
  p_institute_id uuid,
  p_class_id uuid,
  p_name text,
  p_description text default null,
  p_monthly_fee_paise integer default null
) returns public.classes
language plpgsql security definer set search_path = '' as $$
declare
  v_class public.classes;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_class from public.classes
    where institute_id = p_institute_id and id = p_class_id
    for update;
  if not found then
    raise exception 'Class not found' using errcode = 'P0002';
  end if;
  update public.classes
  set name = btrim(p_name),
      description = nullif(btrim(p_description), ''),
      monthly_fee_paise = p_monthly_fee_paise
  where institute_id = p_institute_id and id = p_class_id
  returning * into v_class;
  return v_class;
end $$;

create function public.set_class_status(
  p_institute_id uuid,
  p_class_id uuid,
  p_status text
) returns public.classes
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.academic_sessions;
  v_class public.classes;
begin
  if p_status not in ('active', 'archived') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_class from public.classes
    where institute_id = p_institute_id and id = p_class_id;
  if not found then
    raise exception 'Class not found' using errcode = 'P0002';
  end if;

  select * into v_session from public.academic_sessions
    where institute_id = p_institute_id and id = v_class.session_id
    for share;
  select * into v_class from public.classes
    where institute_id = p_institute_id and id = p_class_id
    for update;

  if p_status = 'archived' and exists (
    select 1 from public.batches b
    join public.students s on s.institute_id = b.institute_id and s.batch_id = b.id
    where b.institute_id = p_institute_id and b.class_id = p_class_id and s.active
  ) then
    raise exception 'Cannot archive class with active students' using errcode = '23514';
  end if;
  if p_status = 'active' and v_session.status <> 'active' then
    raise exception 'Cannot restore class under archived session' using errcode = '23514';
  end if;

  -- Restoring a class never automatically reopens archived child batches.
  update public.classes
  set status = p_status,
      archived_at = case when p_status = 'archived' then coalesce(archived_at, clock_timestamp()) else null end
  where institute_id = p_institute_id and id = p_class_id
  returning * into v_class;
  return v_class;
end $$;

create function public.create_batch(
  p_institute_id uuid,
  p_session_id uuid,
  p_class_id uuid,
  p_name text,
  p_is_default boolean default false,
  p_days text[] default null,
  p_start_time time default null,
  p_end_time time default null,
  p_capacity integer default null,
  p_monthly_fee_paise integer default null
) returns public.batches
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.academic_sessions;
  v_class public.classes;
  v_batch public.batches;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_session from public.academic_sessions
    where institute_id = p_institute_id and id = p_session_id
    for share;
  if not found then
    raise exception 'Session not found' using errcode = '23503';
  end if;
  select * into v_class from public.classes
    where institute_id = p_institute_id and session_id = p_session_id and id = p_class_id
    for share;
  if not found then
    raise exception 'Class not found in specified session' using errcode = '23503';
  end if;
  if v_session.status <> 'active' then
    raise exception 'Cannot create batch under archived session' using errcode = '23514';
  end if;
  if v_class.status <> 'active' then
    raise exception 'Cannot create batch under archived class' using errcode = '23514';
  end if;

  insert into public.batches (
    institute_id, session_id, class_id, name, is_default, days,
    start_time, end_time, capacity, monthly_fee_paise, status
  )
  values (
    p_institute_id, p_session_id, p_class_id, btrim(p_name), coalesce(p_is_default, false), p_days,
    p_start_time, p_end_time, p_capacity, p_monthly_fee_paise, 'active'
  )
  returning * into v_batch;
  return v_batch;
end $$;

create function public.update_batch(
  p_institute_id uuid,
  p_batch_id uuid,
  p_name text,
  p_is_default boolean default false,
  p_days text[] default null,
  p_start_time time default null,
  p_end_time time default null,
  p_capacity integer default null,
  p_monthly_fee_paise integer default null
) returns public.batches
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.batches;
  v_active bigint;
begin
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_batch from public.batches
    where institute_id = p_institute_id and id = p_batch_id;
  if not found then
    raise exception 'Batch not found' using errcode = 'P0002';
  end if;

  perform 1 from public.academic_sessions
    where institute_id = p_institute_id and id = v_batch.session_id
    for share;
  perform 1 from public.classes
    where institute_id = p_institute_id and id = v_batch.class_id
    for share;
  select * into v_batch from public.batches
    where institute_id = p_institute_id and id = p_batch_id
    for update;

  if p_capacity is not null then
    select count(*) into v_active from public.students
      where institute_id = p_institute_id and batch_id = p_batch_id and active;
    if p_capacity < v_active then
      raise exception 'Capacity cannot be less than % currently active students', v_active
        using errcode = '23514';
    end if;
  end if;

  update public.batches
  set name = btrim(p_name),
      is_default = coalesce(p_is_default, false),
      days = p_days,
      start_time = p_start_time,
      end_time = p_end_time,
      capacity = p_capacity,
      monthly_fee_paise = p_monthly_fee_paise
  where institute_id = p_institute_id and id = p_batch_id
  returning * into v_batch;
  return v_batch;
end $$;

create function public.set_batch_status(
  p_institute_id uuid,
  p_batch_id uuid,
  p_status text
) returns public.batches
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.academic_sessions;
  v_class public.classes;
  v_batch public.batches;
  v_active bigint;
begin
  if p_status not in ('active', 'archived') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;
  perform fee_private.lock_admin_tenant(p_institute_id);
  select * into v_batch from public.batches
    where institute_id = p_institute_id and id = p_batch_id;
  if not found then
    raise exception 'Batch not found' using errcode = 'P0002';
  end if;

  select * into v_session from public.academic_sessions
    where institute_id = p_institute_id and id = v_batch.session_id
    for share;
  select * into v_class from public.classes
    where institute_id = p_institute_id and id = v_batch.class_id
    for share;
  select * into v_batch from public.batches
    where institute_id = p_institute_id and id = p_batch_id
    for update;

  if p_status = 'archived' then
    select count(*) into v_active from public.students
      where institute_id = p_institute_id and batch_id = p_batch_id and active;
    if v_active > 0 then
      raise exception 'Cannot archive batch with active students' using errcode = '23514';
    end if;
  else
    if v_session.status <> 'active' then
      raise exception 'Cannot restore batch under archived session' using errcode = '23514';
    end if;
    if v_class.status <> 'active' then
      raise exception 'Cannot restore batch under archived class' using errcode = '23514';
    end if;
  end if;

  update public.batches
  set status = p_status,
      archived_at = case when p_status = 'archived' then coalesce(archived_at, clock_timestamp()) else null end
  where institute_id = p_institute_id and id = p_batch_id
  returning * into v_batch;
  return v_batch;
end $$;

-- Lock down RPC execution strictly to authenticated callers (internal helper enforces admin + term).
revoke all on function public.create_session(uuid, text, text, date, date) from public, anon, authenticated, service_role;
revoke all on function public.update_session(uuid, uuid, text, text, date, date) from public, anon, authenticated, service_role;
revoke all on function public.set_session_status(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.create_class(uuid, uuid, text, text, integer, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.update_class(uuid, uuid, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.set_class_status(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.create_batch(uuid, uuid, uuid, text, boolean, text[], time, time, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.update_batch(uuid, uuid, text, boolean, text[], time, time, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.set_batch_status(uuid, uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.create_session(uuid, text, text, date, date) to authenticated;
grant execute on function public.update_session(uuid, uuid, text, text, date, date) to authenticated;
grant execute on function public.set_session_status(uuid, uuid, text) to authenticated;
grant execute on function public.create_class(uuid, uuid, text, text, integer, boolean, text) to authenticated;
grant execute on function public.update_class(uuid, uuid, text, text, integer) to authenticated;
grant execute on function public.set_class_status(uuid, uuid, text) to authenticated;
grant execute on function public.create_batch(uuid, uuid, uuid, text, boolean, text[], time, time, integer, integer) to authenticated;
grant execute on function public.update_batch(uuid, uuid, text, boolean, text[], time, time, integer, integer) to authenticated;
grant execute on function public.set_batch_status(uuid, uuid, text) to authenticated;
