create schema fee_private;
revoke all on schema fee_private from public, anon, authenticated, service_role;
grant usage on schema fee_private to authenticated;

create table public.institutes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id),
  display_name text not null check (btrim(display_name) <> '')
);

create table public.subscription_plans (
  code text primary key,
  student_limit integer not null check (student_limit > 0),
  admin_limit integer not null check (admin_limit > 0),
  accountant_limit integer not null check (accountant_limit >= 0),
  monthly_paise integer not null check (monthly_paise >= 0),
  yearly_paise integer not null check (yearly_paise >= 0)
);
insert into public.subscription_plans values
  ('free', 49, 1, 0, 0, 0),
  ('starter', 250, 1, 1, 49900, 499900),
  ('growth', 750, 1, 3, 99900, 999900);

-- One current entitlement per institute. History lives in the audit log.
create table public.institute_subscriptions (
  institute_id uuid primary key references public.institutes,
  plan_code text not null references public.subscription_plans,
  quota_revision bigint not null default 0
);

create table public.institute_memberships (
  institute_id uuid not null references public.institute_subscriptions,
  user_id uuid not null references public.profiles,
  role text not null check (role in ('admin', 'accountant')),
  status text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  primary key (institute_id, user_id)
);
create index memberships_by_user on public.institute_memberships(user_id, institute_id)
  where status = 'active';

create table public.academic_sessions (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  primary key (institute_id, id)
);

create table public.batches (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  session_id uuid not null,
  name text not null check (btrim(name) <> ''),
  primary key (institute_id, id),
  foreign key (institute_id, session_id) references public.academic_sessions
);
create index batches_by_session on public.batches(institute_id, session_id);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institute_subscriptions,
  student_id text not null check (student_id = btrim(student_id) and student_id <> ''),
  name text not null check (btrim(name) <> ''),
  guardian_name text not null check (btrim(guardian_name) <> ''),
  mobile text not null check (mobile ~ '^[0-9]{10,15}$'),
  batch_id uuid not null,
  admitted_on date not null default (now() at time zone 'Asia/Kolkata')::date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (institute_id, batch_id) references public.batches
);
create unique index student_code on public.students(institute_id, lower(student_id) text_pattern_ops);
create index student_name on public.students(institute_id, lower(name) text_pattern_ops);
create index student_mobile on public.students(institute_id, mobile text_pattern_ops);
create index student_page on public.students(institute_id, active, id);
create index student_batch on public.students(institute_id, batch_id);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  institute_id uuid not null references public.institutes,
  actor_id uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  entity text not null,
  record_id uuid not null,
  operation text not null,
  previous_state text,
  new_state text
);
create index audit_page on public.audit_logs(institute_id, id desc);

-- Writing one row per institute serializes competing allocations and plan changes.
-- Under snapshot isolation a stale writer must retry the entire transaction.
create function fee_private.check_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  limits public.subscription_plans;
  admins bigint;
  accountants bigint;
begin
  select * into strict limits from public.subscription_plans where code = new.plan_code;
  select count(*) filter (where role = 'admin'), count(*) filter (where role = 'accountant')
    into admins, accountants from public.institute_memberships
    where institute_id = new.institute_id and status = 'active';
  if admins > limits.admin_limit or accountants > limits.accountant_limit then
    raise exception 'Account limit exceeded' using errcode = '23514';
  end if;
  if (select count(*) from public.students where institute_id = new.institute_id and active)
      > limits.student_limit then
    raise exception 'Student limit exceeded' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger enforce_limits before update on public.institute_subscriptions
  for each row execute function fee_private.check_limits();

create function fee_private.reserve_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.institute_subscriptions set quota_revision = quota_revision + 1
    where institute_id = new.institute_id;
  if not found then raise exception 'Missing subscription'; end if;
  return new;
end $$;
create trigger student_capacity after insert or update of active, institute_id on public.students
  for each row when (new.active) execute function fee_private.reserve_capacity();
create trigger member_capacity after insert or update of status, role, institute_id on public.institute_memberships
  for each row when (new.status = 'active') execute function fee_private.reserve_capacity();

create function fee_private.touch_student() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger student_timestamp before update on public.students
  for each row execute function fee_private.touch_student();

-- Keep personal details out of audit snapshots.
create function fee_private.record_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := to_jsonb(old);
  after_row jsonb := to_jsonb(new);
  target uuid := coalesce(after_row->>'id', after_row->>'user_id', after_row->>'institute_id')::uuid;
begin
  insert into public.audit_logs(institute_id, actor_id, entity, record_id, operation, previous_state, new_state)
    values (coalesce((after_row->>'institute_id')::uuid, target), auth.uid(), tg_table_name, target, tg_op,
      concat_ws('/', before_row->>'role', before_row->>'status', before_row->>'plan_code', before_row->>'active'),
      concat_ws('/', after_row->>'role', after_row->>'status', after_row->>'plan_code', after_row->>'active'));
  return new;
end $$;
create trigger subscription_history after insert or update of plan_code on public.institute_subscriptions
  for each row execute function fee_private.record_change();

-- Derive the caller exclusively from Auth. Avoid recursive membership RLS.
create function fee_private.member(tenant uuid, admin_only boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.institute_memberships
    where institute_id = tenant and user_id = (select auth.uid())
      and status = 'active' and (not admin_only or role = 'admin')
  )
$$;
revoke execute on all functions in schema fee_private from public, anon, authenticated, service_role;
grant execute on function fee_private.member(uuid, boolean) to authenticated;

-- Override Supabase default grants only on the objects created here.
do $$
declare
  t text;
begin
  foreach t in array array['institutes','profiles','subscription_plans','institute_subscriptions',
      'institute_memberships','academic_sessions','batches','students','audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['institutes','institute_memberships','academic_sessions','batches','students'] loop
    execute format('create trigger history after insert or update on public.%I
      for each row execute function fee_private.record_change()', t);
  end loop;
  foreach t in array array['academic_sessions','batches','students'] loop
    execute format('create policy read_member on public.%I for select to authenticated
      using (fee_private.member(institute_id))', t);
    execute format('create policy add_admin on public.%I for insert to authenticated
      with check (fee_private.member(institute_id, true))', t);
    execute format('create policy edit_admin on public.%I for update to authenticated
      using (fee_private.member(institute_id, true)) with check (fee_private.member(institute_id, true))', t);
  end loop;
end $$;
create policy my_profile on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy catalog on public.subscription_plans for select to authenticated using (true);
create policy my_institutes on public.institutes for select to authenticated using (fee_private.member(id));
create policy my_subscriptions on public.institute_subscriptions for select to authenticated
  using (fee_private.member(institute_id));
create policy membership_directory on public.institute_memberships for select to authenticated
  using (fee_private.member(institute_id, user_id <> (select auth.uid())));
create policy admin_history on public.audit_logs for select to authenticated using (fee_private.member(institute_id, true));

grant insert (institute_id, name, starts_on, ends_on), update (name, starts_on, ends_on)
  on public.academic_sessions to authenticated;
grant insert (institute_id, session_id, name), update (name, session_id) on public.batches to authenticated;
grant insert (institute_id, student_id, name, guardian_name, mobile, batch_id, admitted_on, active),
  update (name, guardian_name, mobile, batch_id, admitted_on, active) on public.students to authenticated;

-- Trusted provisioning only. No default student or audit access for the service role.
grant select, insert on public.institutes, public.profiles, public.institute_memberships,
  public.institute_subscriptions to service_role;
grant select on public.subscription_plans to service_role;
grant update (role, status) on public.institute_memberships to service_role;
grant update (plan_code) on public.institute_subscriptions to service_role;
revoke all on sequence public.audit_logs_id_seq from public, anon, authenticated, service_role;
