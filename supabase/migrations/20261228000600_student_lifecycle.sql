-- Phase 04B.1 — Real Student Management Database & Enrollment Lifecycle
-- Numbered 20261228000600 to sit safely after PR #10 (20261224000400) and PR #13 (20261226000500).
-- Additive, non-destructive migration:
--   - Preserves all existing student UUIDs, student_id codes, numbering sequences and batch links.
--   - Adds optional student profile fields (NO student photo column or storage bucket).
--   - Adds append-only student_enrollment_events with honest baseline rows (effective_date = NULL).
--   - Adds tenant-scoped idempotency store (fee_private.idempotency_requests) using SHA-256 payload hashes.
--   - Replaces direct authenticated INSERT/UPDATE grants on public.students atomically with narrow RPCs.
--   - Adds bounded SECURITY INVOKER read RPCs for directory search, duplicate preview and profile/history.

-- ---------------------------------------------------------------------------
-- 1. Pure helpers (IMMUTABLE, safe for indexes & deterministic hashing)
-- ---------------------------------------------------------------------------
create function fee_private.normalize_phone(input text) returns text
language sql immutable strict set search_path = '' as $$
  select case
    when length(d) = 12 and d like '91%' then substr(d, 3)
    when length(d) = 11 and d like '0%' then substr(d, 2)
    else d
  end
  from (select regexp_replace(input, '\D', '', 'g') as d) s
$$;

create function fee_private.student_payload_hash(payload jsonb) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(payload, '{}'::jsonb)::text, 'UTF8')), 'hex')
$$;

-- Pure string helpers contain zero table access; grant execute to authenticated so
-- SECURITY INVOKER duplicate checks can invoke them and hit students_dup_lookup index.
revoke all on function fee_private.normalize_phone(text) from public, anon, authenticated, service_role;
revoke all on function fee_private.student_payload_hash(jsonb) from public, anon, authenticated, service_role;
grant execute on function fee_private.normalize_label(text) to authenticated;
grant execute on function fee_private.normalize_phone(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Preflight compatibility guards (fail loudly on incompatible legacy rows)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.students where not isfinite(admitted_on)) then
    raise exception 'Preflight failed: students contains non-finite admitted_on dates';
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
-- 3. Additive student profile fields & optimistic locking version
--    NOTE: mobile is intentionally NOT unique (siblings share guardian numbers).
--    NO student photo column is added (out of MVP scope).
-- ---------------------------------------------------------------------------
alter table public.students
  add column guardian_relation text check (guardian_relation is null or guardian_relation in ('Father', 'Mother', 'Guardian', 'Relative')),
  add column father_name text check (father_name is null or (length(btrim(father_name)) between 1 and 120)),
  add column mother_name text check (mother_name is null or (length(btrim(mother_name)) between 1 and 120)),
  add column alternate_mobile text check (alternate_mobile is null or alternate_mobile ~ '^[0-9]{10,15}$'),
  add column whatsapp_same boolean not null default true,
  add column whatsapp_mobile text check (whatsapp_mobile is null or whatsapp_mobile ~ '^[0-9]{10,15}$'),
  add column admission_number text check (admission_number is null or (admission_number = btrim(admission_number) and length(admission_number) between 1 and 60)),
  add column roll_number text check (roll_number is null or (roll_number = btrim(roll_number) and length(roll_number) between 1 and 40)),
  add column date_of_birth date check (date_of_birth is null or isfinite(date_of_birth)),
  add column gender text check (gender is null or gender in ('Male', 'Female', 'Other')),
  add column previous_school text check (previous_school is null or length(btrim(previous_school)) <= 160),
  add column address text check (address is null or length(btrim(address)) <= 400),
  add column remarks text check (remarks is null or length(btrim(remarks)) <= 400),
  add column deactivated_on date check (deactivated_on is null or isfinite(deactivated_on)),
  add column deactivation_reason text check (deactivation_reason is null or length(btrim(deactivation_reason)) between 2 and 240),
  add column version bigint not null default 1 check (version >= 1),
  add constraint students_distinct_mobile check (alternate_mobile <> fee_private.normalize_phone(mobile)),
  add constraint students_whatsapp_consistent check (whatsapp_same or whatsapp_mobile is not null),
  add constraint students_active_deactivation_clear check (not active or (deactivated_on is null and deactivation_reason is null)),
  add constraint students_deactivation_pair check (active or (deactivated_on is null) = (deactivation_reason is null)),
  add constraint students_deactivated_after_admit check (deactivated_on is null or deactivated_on >= admitted_on),
  add constraint students_dob_before_admit check (date_of_birth is null or date_of_birth <= admitted_on);

create index students_admission_no
  on public.students (institute_id, lower(admission_number) text_pattern_ops)
  where admission_number is not null;
create index students_roll_no
  on public.students (institute_id, lower(roll_number) text_pattern_ops)
  where roll_number is not null;
create index students_dup_lookup
  on public.students (institute_id, fee_private.normalize_label(name), fee_private.normalize_phone(mobile));
create index students_phone_prefix on public.students
  (institute_id, fee_private.normalize_phone(mobile) text_pattern_ops);

-- ---------------------------------------------------------------------------
-- 4. Append-only student enrollment events (tenant-scoped, minimal non-PII)
--    Do NOT store student/guardian names, phone numbers, DOB or addresses here.
-- ---------------------------------------------------------------------------
create table public.student_enrollment_events (
  id bigint generated always as identity primary key,
  institute_id uuid not null references public.institutes,
  student_id uuid not null,
  event_type text not null check (event_type in ('baseline', 'admitted', 'transferred', 'deactivated', 'reactivated', 'updated')),
  from_batch_id uuid,
  to_batch_id uuid,
  effective_date date check (effective_date is null or isfinite(effective_date)),
  reason_code text check (reason_code is null or length(btrim(reason_code)) between 1 and 80),
  reason_note text check (reason_note is null or length(btrim(reason_note)) <= 240),
  actor_id uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, from_batch_id) references public.batches (institute_id, id),
  foreign key (institute_id, to_batch_id) references public.batches (institute_id, id),
  check (event_type <> 'transferred' or (from_batch_id is not null and to_batch_id is not null and from_batch_id <> to_batch_id)),
  check (event_type <> 'admitted' or (to_batch_id is not null and effective_date is not null)),
  check (event_type <> 'deactivated' or (from_batch_id is not null and to_batch_id is null and effective_date is not null and reason_code is not null)),
  check (event_type <> 'reactivated' or (to_batch_id is not null and effective_date is not null))
);

create index enrollment_events_by_student
  on public.student_enrollment_events (institute_id, student_id, effective_date desc nulls last, id desc);

alter table public.student_enrollment_events enable row level security;
revoke all on public.student_enrollment_events from public, anon, authenticated, service_role;
revoke all on sequence public.student_enrollment_events_id_seq from public, anon, authenticated, service_role;
grant select on public.student_enrollment_events to authenticated;
create policy read_member on public.student_enrollment_events for select to authenticated
  using (fee_private.member(institute_id, true));

create function fee_private.append_only_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Enrollment history is append-only' using errcode = '42501';
end $$;
revoke all on function fee_private.append_only_guard() from public, anon, authenticated, service_role;
create trigger enrollment_events_append_only
  before update or delete on public.student_enrollment_events
  for each row execute function fee_private.append_only_guard();

-- Backfill honest baseline records for all pre-existing students.
-- effective_date stays NULL so no historical movement/start date is fabricated.
insert into public.student_enrollment_events (
  institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, actor_id
)
select s.institute_id, s.id, 'baseline', null, s.batch_id, null, 'legacy_baseline', null
from public.students s;

-- ---------------------------------------------------------------------------
-- 5. Tenant-scoped idempotency store (private schema, unexposed to Data API)
-- ---------------------------------------------------------------------------
create table fee_private.idempotency_requests (
  institute_id uuid not null references public.institutes,
  request_key text not null check (length(btrim(request_key)) between 8 and 128),
  operation text not null check (operation in ('admit_student', 'update_student', 'transfer_student', 'deactivate_student', 'reactivate_student')),
  payload_hash text not null,
  actor_id uuid not null,
  student_id uuid not null,
  event_id bigint not null references public.student_enrollment_events(id),
  foreign key (institute_id,student_id) references public.students(institute_id,id),
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, request_key)
);
alter table fee_private.idempotency_requests enable row level security;
revoke all on fee_private.idempotency_requests from public, anon, authenticated, service_role;

-- Only return private fields to a currently authorized admin. Never persist a
-- second copy of contact data. Replays read the current row, not a stale snapshot.
create function fee_private.student_details(tenant uuid, student uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when fee_private.member(tenant,true) then jsonb_build_object(
      'id',s.id,'institute_id',s.institute_id,'student_id',s.student_id,'name',s.name,
      'guardian_name',s.guardian_name,'guardian_relation',s.guardian_relation,
      'father_name',s.father_name,'mother_name',s.mother_name,'mobile',s.mobile,
      'alternate_mobile',s.alternate_mobile,'whatsapp_same',s.whatsapp_same,
      'whatsapp_mobile',s.whatsapp_mobile,'batch_id',s.batch_id,'active',s.active,
      'admission_number',s.admission_number,'roll_number',s.roll_number,
      'admitted_on',s.admitted_on,'date_of_birth',s.date_of_birth,'gender',s.gender,
      'previous_school',s.previous_school,'address',s.address,'remarks',s.remarks,
      'deactivated_on',s.deactivated_on,'deactivation_reason',s.deactivation_reason,
      'version',s.version,'created_at',s.created_at,'updated_at',s.updated_at)
    else jsonb_build_object('id',s.id,'institute_id',s.institute_id,'student_id',s.student_id,
      'name',s.name,'guardian_name',s.guardian_name,'mobile',s.mobile,'batch_id',s.batch_id,
      'admitted_on',s.admitted_on,'active',s.active,'version',s.version) end
  from public.students s where s.institute_id=tenant and s.id=student and fee_private.member(tenant)
$$;
revoke all on function fee_private.student_details(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function fee_private.student_details(uuid,uuid) to authenticated;

create function fee_private.finish_student_write(
  tenant uuid, key_text text, op text, fingerprint text, student uuid, event bigint
) returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into fee_private.idempotency_requests (
    institute_id, request_key, operation, payload_hash, actor_id, student_id, event_id
  ) values (tenant,btrim(key_text),op,fingerprint,auth.uid(),student,event);
  return jsonb_build_object('student',fee_private.student_details(tenant,student),
    'event_id',event,'replayed',false);
end $$;
revoke all on function fee_private.finish_student_write(uuid,text,text,text,uuid,bigint)
  from public,anon,authenticated,service_role;

create function fee_private.check_idempotency(
  p_institute_id uuid,
  p_request_key text,
  p_operation text,
  p_payload_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text := btrim(coalesce(p_request_key, ''));
  v_existing fee_private.idempotency_requests;
begin
  if v_key ~ '[[:space:]]' or length(v_key) < 8 or length(v_key) > 128 then
    raise exception 'Request key must be between 8 and 128 characters' using errcode = '22023';
  end if;
  select * into v_existing
  from fee_private.idempotency_requests
  where institute_id = p_institute_id and request_key = v_key;
  if not found then
    return null;
  end if;
  if v_existing.actor_id is distinct from auth.uid() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if v_existing.operation <> p_operation or v_existing.payload_hash <> p_payload_hash then
    raise exception 'Idempotency key reused with conflicting payload' using errcode = '22023';
  end if;
  return jsonb_build_object('student',fee_private.student_details(p_institute_id,v_existing.student_id),
    'event_id',v_existing.event_id,'replayed',true);
end $$;
revoke all on function fee_private.check_idempotency(uuid, text, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Strengthen student timestamp/version & date-guard triggers
--    Lock order remains identical to Phase 05B.1:
--      1. Subscription row FOR UPDATE, membership FOR SHARE NOWAIT, then existing student FOR UPDATE
--      2. Session FOR SHARE
--      3. Class FOR SHARE
--      4. Batch(es) FOR UPDATE in id ASC order
--      5. Student numbering lock (assign_student_id)
-- ---------------------------------------------------------------------------
create or replace function fee_private.touch_student() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  new.version := old.version + 1;
  return new;
end $$;
revoke all on function fee_private.touch_student() from public, anon, authenticated, service_role;

create or replace function fee_private.guard_student_enrollment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.batches;
  v_class public.classes;
  v_session public.academic_sessions;
  v_check_dest boolean;
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
begin
  if current_setting('role') = 'authenticated' then
    perform fee_private.lock_tenant_write(new.institute_id, tg_op = 'UPDATE' or not new.active);
  else
    perform 1 from public.institute_subscriptions where institute_id = new.institute_id for update;
  end if;

  if (tg_op = 'INSERT' or new.admitted_on is distinct from old.admitted_on)
      and (not isfinite(new.admitted_on) or new.admitted_on > v_today) then
    raise exception 'Invalid admission date' using errcode = '23514';
  end if;
  if new.date_of_birth is not null
      and (not isfinite(new.date_of_birth) or new.date_of_birth > v_today) then
    raise exception 'Date of birth cannot be in the future' using errcode = '23514';
  end if;
  if new.deactivated_on is not null
      and (not isfinite(new.deactivated_on) or new.deactivated_on > v_today) then
    raise exception 'Deactivation date cannot be in the future' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id then
      raise exception 'Student UUID is immutable' using errcode = '23514';
    end if;
    if new.institute_id is distinct from old.institute_id then
      raise exception 'Tenant key is immutable' using errcode = '23514';
    end if;
    if new.student_id is distinct from old.student_id then
      raise exception 'Student ID is immutable' using errcode = '23514';
    end if;
  end if;

  v_check_dest := new.active and (
    tg_op = 'INSERT' or not old.active or new.batch_id is distinct from old.batch_id
    or new.institute_id is distinct from old.institute_id
  );
  if not v_check_dest then
    return new;
  end if;

  select * into v_batch from public.batches
    where institute_id = new.institute_id and id = new.batch_id;
  if not found then
    return new;
  end if;

  select * into v_session from public.academic_sessions
    where institute_id = new.institute_id and id = v_batch.session_id
    for share;

  select * into v_class from public.classes
    where institute_id = new.institute_id
      and session_id = v_batch.session_id
      and id = v_batch.class_id
    for share;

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

  select * into v_batch from public.batches
    where institute_id = new.institute_id and id = new.batch_id;
  if v_session.status <> 'active' then
    raise exception 'Admissions are closed for archived session' using errcode = '23514';
  end if;
  if v_session.kind = 'dated' and v_today not between v_session.starts_on and v_session.ends_on then
    raise exception 'Admissions are closed outside session dates' using errcode = '23514';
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

drop trigger "01_guard_student_enrollment" on public.students;
create trigger "01_guard_student_enrollment"
  before insert or update of active, batch_id, institute_id, admitted_on, date_of_birth, deactivated_on, student_id, id
  on public.students
  for each row execute function fee_private.guard_student_enrollment();

-- ---------------------------------------------------------------------------
-- 7. Atomically revoke direct authenticated INSERT/UPDATE on public.students.
--    Direct SELECT stays available under RLS. All mutations go through RPCs.
-- ---------------------------------------------------------------------------
revoke insert, update, select on public.students from authenticated;
grant select (id,institute_id,student_id,name,guardian_name,mobile,batch_id,admitted_on,
  active,admission_number,roll_number,deactivated_on,version) on public.students to authenticated;
drop policy add_admin on public.students;
drop policy edit_admin on public.students;
drop policy accountant_admission on public.students;
drop policy current_insert on public.students;
drop policy current_update on public.students;

-- ---------------------------------------------------------------------------
-- 8. Transactional Write RPCs (narrowly scoped, SECURITY DEFINER, empty search_path)
-- ---------------------------------------------------------------------------
create function fee_private.lock_student_write(tenant uuid, admin_only boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform fee_private.lock_tenant_write(tenant,admin_only);
  perform 1 from public.institute_memberships
    where institute_id=tenant and user_id=auth.uid() and status='active'
      and (not admin_only or role='admin') for share nowait;
  if not found then
    raise exception 'Access denied' using errcode='42501';
  end if;
end $$;
revoke all on function fee_private.lock_student_write(uuid,boolean) from public,anon,authenticated,service_role;

create function public.admit_student(
  p_institute_id uuid,
  p_request_key text,
  p_batch_id uuid,
  p_name text,
  p_guardian_name text,
  p_mobile text,
  p_admitted_on date default null,
  p_student_id text default null,
  p_guardian_relation text default null,
  p_father_name text default null,
  p_mother_name text default null,
  p_alternate_mobile text default null,
  p_whatsapp_same boolean default true,
  p_whatsapp_mobile text default null,
  p_admission_number text default null,
  p_roll_number text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_previous_school text default null,
  p_address text default null,
  p_remarks text default null,
  p_confirm_duplicate boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_admitted_on date := coalesce(p_admitted_on, v_today);
  v_explicit_code text := nullif(btrim(p_student_id), '');
  v_mobile text := fee_private.normalize_phone(coalesce(p_mobile, ''));
  v_alt_mobile text := case when nullif(btrim(p_alternate_mobile), '') is null then null else fee_private.normalize_phone(p_alternate_mobile) end;
  v_wa_same boolean := coalesce(p_whatsapp_same, true);
  v_wa_mobile text := case when v_wa_same or nullif(btrim(p_whatsapp_mobile), '') is null then null else fee_private.normalize_phone(p_whatsapp_mobile) end;
  v_payload_hash text;
  v_cached jsonb;
  v_row public.students;
  v_event_id bigint;
begin
  -- Both active admins and active accountants can admit (term must be active & unexpired).
  perform fee_private.lock_student_write(p_institute_id, false);

  if length(v_explicit_code)>100 or v_explicit_code ~ '[[:cntrl:]]' or v_explicit_code ~ '^[[:space:]]+$' then
    raise exception 'Invalid imported student ID' using errcode='22023';
  end if;
  if v_explicit_code is not null and not fee_private.member(p_institute_id, true) then
    raise exception 'Only institute admins can supply imported student IDs' using errcode = '42501';
  end if;

  if length(fee_private.normalize_label(coalesce(p_name,''))) not between 2 and 100
     or length(fee_private.normalize_label(coalesce(p_guardian_name,''))) not between 2 and 100 then
    raise exception 'Invalid student or guardian name' using errcode='22023';
  end if;
  v_payload_hash := fee_private.student_payload_hash(jsonb_build_object(
    'batch_id', p_batch_id,
    'name', btrim(coalesce(p_name, '')),
    'guardian_name', btrim(coalesce(p_guardian_name, '')),
    'mobile', v_mobile,
    'admitted_on', p_admitted_on,
    'student_id', v_explicit_code,
    'guardian_relation', nullif(btrim(p_guardian_relation), ''),
    'father_name', nullif(btrim(p_father_name), ''),
    'mother_name', nullif(btrim(p_mother_name), ''),
    'alternate_mobile', v_alt_mobile,
    'whatsapp_same', v_wa_same,
    'whatsapp_mobile', v_wa_mobile,
    'admission_number', nullif(btrim(p_admission_number), ''),
    'roll_number', nullif(btrim(p_roll_number), ''),
    'date_of_birth', p_date_of_birth,
    'gender', nullif(btrim(p_gender), ''),
    'previous_school', nullif(btrim(p_previous_school), ''),
    'address', nullif(btrim(p_address), ''),
    'remarks', nullif(btrim(p_remarks), ''),
    'confirm_duplicate', coalesce(p_confirm_duplicate, false)
  ));

  v_cached := fee_private.check_idempotency(p_institute_id, p_request_key, 'admit_student', v_payload_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if v_mobile !~ '^[6-9][0-9]{9}$' or p_mobile !~ '^[+() 0-9-]+$' then
    raise exception 'Invalid primary mobile number' using errcode = '22023';
  end if;
  if (v_alt_mobile is not null and (p_alternate_mobile !~ '^[+() 0-9-]+$' or v_alt_mobile !~ '^[6-9][0-9]{9}$'))
     or (v_wa_mobile is not null and (p_whatsapp_mobile !~ '^[+() 0-9-]+$' or v_wa_mobile !~ '^[6-9][0-9]{9}$')) then
    raise exception 'Invalid alternate or WhatsApp number' using errcode='22023';
  end if;
  if not v_wa_same and v_wa_mobile is null then
    raise exception 'WhatsApp number is required when different from primary mobile' using errcode = '22023';
  end if;

  -- Probable duplicate guard (same normalized name + primary mobile, active or inactive).
  -- Legitimate siblings sharing a mobile with different names are ALWAYS allowed silently.
  if not coalesce(p_confirm_duplicate, false) and exists (
    select 1 from public.students s
    where s.institute_id = p_institute_id
      and fee_private.normalize_label(s.name) = fee_private.normalize_label(coalesce(p_name, ''))
      and fee_private.normalize_phone(s.mobile) = v_mobile
  ) then
    raise exception 'Probable duplicate student detected; confirm explicitly to proceed'
      using errcode = 'P0001';
  end if;

  insert into public.students (
    institute_id, student_id, name, guardian_name, mobile, batch_id, admitted_on, active,
    guardian_relation, father_name, mother_name, alternate_mobile, whatsapp_same, whatsapp_mobile,
    admission_number, roll_number, date_of_birth, gender, previous_school, address, remarks
  )
  values (
    p_institute_id,
    v_explicit_code,
    btrim(p_name),
    btrim(p_guardian_name),
    v_mobile,
    p_batch_id,
    v_admitted_on,
    true,
    nullif(btrim(p_guardian_relation), ''),
    nullif(btrim(p_father_name), ''),
    nullif(btrim(p_mother_name), ''),
    v_alt_mobile,
    v_wa_same,
    v_wa_mobile,
    nullif(btrim(p_admission_number), ''),
    nullif(btrim(p_roll_number), ''),
    p_date_of_birth,
    nullif(btrim(p_gender), ''),
    nullif(btrim(p_previous_school), ''),
    nullif(btrim(p_address), ''),
    nullif(btrim(p_remarks), '')
  )
  returning * into v_row;

  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, actor_id
  )
  values (
    p_institute_id, v_row.id, 'admitted', null, v_row.batch_id, v_row.admitted_on, 'new_admission', auth.uid()
  )
  returning id into v_event_id;

  return fee_private.finish_student_write(p_institute_id,p_request_key,'admit_student',
    v_payload_hash,v_row.id,v_event_id);
end $$;

create function public.update_student_profile(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_expected_version bigint,
  p_name text,
  p_guardian_name text,
  p_mobile text,
  p_admitted_on date,
  p_guardian_relation text default null,
  p_father_name text default null,
  p_mother_name text default null,
  p_alternate_mobile text default null,
  p_whatsapp_same boolean default null,
  p_whatsapp_mobile text default null,
  p_admission_number text default null,
  p_roll_number text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_previous_school text default null,
  p_address text default null,
  p_remarks text default null,
  p_reason_note text default null,
  p_clear_fields text[] default array[]::text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mobile text := fee_private.normalize_phone(coalesce(p_mobile, ''));
  v_alt_mobile text := case when nullif(btrim(p_alternate_mobile), '') is null then null else fee_private.normalize_phone(p_alternate_mobile) end;
  v_wa_same boolean := p_whatsapp_same;
  v_wa_mobile text := case when v_wa_same or nullif(btrim(p_whatsapp_mobile), '') is null then null else fee_private.normalize_phone(p_whatsapp_mobile) end;
  v_clear text[] := coalesce(p_clear_fields, array[]::text[]);
  v_payload_hash text;
  v_cached jsonb;
  v_row public.students;
  v_earliest_event date;
  v_event_id bigint;
begin
  perform fee_private.lock_student_write(p_institute_id, true);

  v_payload_hash := fee_private.student_payload_hash(jsonb_build_object(
    'student_id', p_student_id,
    'expected_version', p_expected_version,
    'clear_fields', v_clear,
    'name', btrim(coalesce(p_name, '')),
    'guardian_name', btrim(coalesce(p_guardian_name, '')),
    'mobile', v_mobile,
    'admitted_on', p_admitted_on,
    'guardian_relation', nullif(btrim(p_guardian_relation), ''),
    'father_name', nullif(btrim(p_father_name), ''),
    'mother_name', nullif(btrim(p_mother_name), ''),
    'alternate_mobile', v_alt_mobile,
    'whatsapp_same', v_wa_same,
    'whatsapp_mobile', v_wa_mobile,
    'admission_number', nullif(btrim(p_admission_number), ''),
    'roll_number', nullif(btrim(p_roll_number), ''),
    'date_of_birth', p_date_of_birth,
    'gender', nullif(btrim(p_gender), ''),
    'previous_school', nullif(btrim(p_previous_school), ''),
    'address', nullif(btrim(p_address), ''),
    'remarks', nullif(btrim(p_remarks), ''),
    'reason_note', nullif(btrim(p_reason_note), '')
  ));

  v_cached := fee_private.check_idempotency(p_institute_id, p_request_key, 'update_student', v_payload_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_row from public.students
    where institute_id = p_institute_id and id = p_student_id
    for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or v_row.version <> p_expected_version then
    raise exception 'Stale student update; reload and retry' using errcode = '40001';
  end if;
  if (btrim(p_name) is distinct from v_row.name and length(fee_private.normalize_label(coalesce(p_name,''))) not between 2 and 100)
     or (btrim(p_guardian_name) is distinct from v_row.guardian_name and length(fee_private.normalize_label(coalesce(p_guardian_name,''))) not between 2 and 100) then
    raise exception 'Invalid student or guardian name' using errcode='22023';
  end if;
  if p_mobile = v_row.mobile then
    v_mobile := v_row.mobile; -- preserve unchanged legacy values
  elsif v_mobile !~ '^[6-9][0-9]{9}$' or p_mobile !~ '^[+() 0-9-]+$' then
    raise exception 'Invalid primary mobile number' using errcode = '22023';
  end if;
  if coalesce(array_ndims(v_clear),1) <> 1 or exists (select from unnest(v_clear) k where k is null or k not in ('guardian_relation','father_name','mother_name','alternate_mobile','admission_number','roll_number','date_of_birth','gender','previous_school','address','remarks')) then
    raise exception 'Unknown or protected clear field' using errcode='22023';
  end if;
  -- False selects a custom number. Supplying a number alone also selects it.
  -- True explicitly resets WhatsApp to the primary mobile.
  v_wa_same := coalesce(p_whatsapp_same, case when v_wa_mobile is not null then false else v_row.whatsapp_same end);
  v_wa_mobile := case when not v_wa_same then coalesce(v_wa_mobile,v_row.whatsapp_mobile) end;
  if (v_alt_mobile is not null and (p_alternate_mobile !~ '^[+() 0-9-]+$' or v_alt_mobile !~ '^[6-9][0-9]{9}$'))
     or (v_wa_mobile is not null and (p_whatsapp_mobile !~ '^[+() 0-9-]+$' or v_wa_mobile !~ '^[6-9][0-9]{9}$')) then
    raise exception 'Invalid alternate or WhatsApp number' using errcode='22023';
  end if;
  if not v_wa_same and v_wa_mobile is null then
    raise exception 'WhatsApp number is required when different from primary mobile' using errcode = '22023';
  end if;

  select min(effective_date) into v_earliest_event
  from public.student_enrollment_events
  where institute_id = p_institute_id and student_id = p_student_id
    and event_type in ('transferred', 'deactivated', 'reactivated')
    and effective_date is not null;
  if v_earliest_event is not null and p_admitted_on > v_earliest_event then
    raise exception 'Admission date cannot follow existing enrollment transition (%)' , v_earliest_event
      using errcode = '23514';
  end if;

  update public.students
  set name = btrim(p_name),
      guardian_name = btrim(p_guardian_name),
      mobile = v_mobile,
      admitted_on = p_admitted_on,
      guardian_relation = case when 'guardian_relation' = any(v_clear) then null else coalesce(nullif(btrim(p_guardian_relation), ''), v_row.guardian_relation) end,
      father_name = case when 'father_name' = any(v_clear) then null else coalesce(nullif(btrim(p_father_name), ''), v_row.father_name) end,
      mother_name = case when 'mother_name' = any(v_clear) then null else coalesce(nullif(btrim(p_mother_name), ''), v_row.mother_name) end,
      alternate_mobile = case when 'alternate_mobile' = any(v_clear) then null else coalesce(v_alt_mobile, v_row.alternate_mobile) end,
      whatsapp_same = v_wa_same,
      whatsapp_mobile = v_wa_mobile,
      admission_number = case when 'admission_number' = any(v_clear) then null else coalesce(nullif(btrim(p_admission_number), ''), v_row.admission_number) end,
      roll_number = case when 'roll_number' = any(v_clear) then null else coalesce(nullif(btrim(p_roll_number), ''), v_row.roll_number) end,
      date_of_birth = case when 'date_of_birth' = any(v_clear) then null else coalesce(p_date_of_birth, v_row.date_of_birth) end,
      gender = case when 'gender' = any(v_clear) then null else coalesce(nullif(btrim(p_gender), ''), v_row.gender) end,
      previous_school = case when 'previous_school' = any(v_clear) then null else coalesce(nullif(btrim(p_previous_school), ''), v_row.previous_school) end,
      address = case when 'address' = any(v_clear) then null else coalesce(nullif(btrim(p_address), ''), v_row.address) end,
      remarks = case when 'remarks' = any(v_clear) then null else coalesce(nullif(btrim(p_remarks), ''), v_row.remarks) end
  where institute_id = p_institute_id and id = p_student_id
  returning * into v_row;

  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, reason_note, actor_id
  )
  values (
    p_institute_id, v_row.id, 'updated', v_row.batch_id, v_row.batch_id,
    (statement_timestamp() at time zone 'Asia/Kolkata')::date,
    'profile_updated', nullif(btrim(p_reason_note), ''), auth.uid()
  )
  returning id into v_event_id;

  return fee_private.finish_student_write(p_institute_id,p_request_key,'update_student',
    v_payload_hash,v_row.id,v_event_id);
end $$;

create function public.transfer_student_batch(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_target_batch_id uuid,
  p_effective_date date,
  p_reason text default null,
  p_expected_version bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_payload_hash text;
  v_cached jsonb;
  v_student public.students;
  v_from_batch uuid;
  v_latest_event date;
  v_event_id bigint;
begin
  perform fee_private.lock_student_write(p_institute_id, true);

  v_payload_hash := fee_private.student_payload_hash(jsonb_build_object(
    'student_id', p_student_id,
    'target_batch_id', p_target_batch_id,
    'effective_date', p_effective_date,
    'reason', nullif(btrim(p_reason), ''),
    'expected_version', p_expected_version
  ));

  v_cached := fee_private.check_idempotency(p_institute_id, p_request_key, 'transfer_student', v_payload_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if p_effective_date is null or not isfinite(p_effective_date) or p_effective_date > v_today then
    raise exception 'Invalid transfer effective date' using errcode = '23514';
  end if;

  select * into v_student from public.students
    where institute_id = p_institute_id and id = p_student_id
    for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or v_student.version <> p_expected_version then
    raise exception 'Stale student update; reload and retry' using errcode = '40001';
  end if;
  if not v_student.active then
    raise exception 'Inactive students cannot be transferred; use reactivation instead' using errcode = '23514';
  end if;
  if p_target_batch_id is null or p_target_batch_id = v_student.batch_id then
    raise exception 'Choose a different destination batch' using errcode = '22023';
  end if;
  if p_effective_date < v_student.admitted_on then
    raise exception 'Transfer date cannot precede admission date (%)' , v_student.admitted_on
      using errcode = '23514';
  end if;

  select max(effective_date) into v_latest_event
  from public.student_enrollment_events
  where institute_id = p_institute_id and student_id = p_student_id
    and event_type in ('transferred', 'deactivated', 'reactivated')
    and effective_date is not null;
  if v_latest_event is not null and p_effective_date < v_latest_event then
    raise exception 'Transfer date cannot precede latest enrollment transition (%)' , v_latest_event
      using errcode = '23514';
  end if;

  v_from_batch := v_student.batch_id;

  -- Active transfer does NOT increase active institute count; still checks destination batch & open hierarchy.
  update public.students
  set batch_id = p_target_batch_id
  where institute_id = p_institute_id and id = p_student_id
  returning * into v_student;

  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, reason_note, actor_id
  )
  values (
    p_institute_id, v_student.id, 'transferred', v_from_batch, p_target_batch_id,
    p_effective_date, 'batch_transfer', nullif(btrim(p_reason), ''), auth.uid()
  )
  returning id into v_event_id;

  return fee_private.finish_student_write(p_institute_id,p_request_key,'transfer_student',
    v_payload_hash,v_student.id,v_event_id);
end $$;

create function public.deactivate_student(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_effective_date date,
  p_reason_code text,
  p_reason_note text default null,
  p_expected_version bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_reason_code text := nullif(btrim(p_reason_code), '');
  v_reason_note text := nullif(btrim(p_reason_note), '');
  v_payload_hash text;
  v_cached jsonb;
  v_student public.students;
  v_latest_event date;
  v_event_id bigint;
begin
  perform fee_private.lock_student_write(p_institute_id, true);

  v_payload_hash := fee_private.student_payload_hash(jsonb_build_object(
    'student_id', p_student_id,
    'effective_date', p_effective_date,
    'reason_code', v_reason_code,
    'reason_note', v_reason_note,
    'expected_version', p_expected_version
  ));

  v_cached := fee_private.check_idempotency(p_institute_id, p_request_key, 'deactivate_student', v_payload_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if length(coalesce(v_reason_code,'')) not between 2 and 80 then
    raise exception 'Deactivation reason is required' using errcode = '22023';
  end if;
  if p_effective_date is null or not isfinite(p_effective_date) or p_effective_date > v_today then
    raise exception 'Invalid deactivation effective date' using errcode = '23514';
  end if;

  select * into v_student from public.students
    where institute_id = p_institute_id and id = p_student_id
    for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or v_student.version <> p_expected_version then
    raise exception 'Stale student update; reload and retry' using errcode = '40001';
  end if;
  if not v_student.active then
    raise exception 'Student is already inactive' using errcode = '23514';
  end if;
  if p_effective_date < v_student.admitted_on then
    raise exception 'Deactivation date cannot precede admission date (%)' , v_student.admitted_on
      using errcode = '23514';
  end if;

  select max(effective_date) into v_latest_event
  from public.student_enrollment_events
  where institute_id = p_institute_id and student_id = p_student_id
    and event_type in ('transferred', 'deactivated', 'reactivated')
    and effective_date is not null;
  if v_latest_event is not null and p_effective_date < v_latest_event then
    raise exception 'Deactivation date cannot precede latest enrollment transition (%)' , v_latest_event
      using errcode = '23514';
  end if;

  update public.students
  set active = false,
      deactivated_on = p_effective_date,
      deactivation_reason = coalesce(v_reason_note, v_reason_code)
  where institute_id = p_institute_id and id = p_student_id
  returning * into v_student;

  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, reason_note, actor_id
  )
  values (
    p_institute_id, v_student.id, 'deactivated', v_student.batch_id, null,
    p_effective_date, v_reason_code, v_reason_note, auth.uid()
  )
  returning id into v_event_id;

  return fee_private.finish_student_write(p_institute_id,p_request_key,'deactivate_student',
    v_payload_hash,v_student.id,v_event_id);
end $$;

create function public.reactivate_student(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_target_batch_id uuid,
  p_effective_date date,
  p_reason_note text default null,
  p_expected_version bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_reason_note text := nullif(btrim(p_reason_note), '');
  v_payload_hash text;
  v_cached jsonb;
  v_student public.students;
  v_from_batch uuid;
  v_latest_event date;
  v_event_id bigint;
begin
  perform fee_private.lock_student_write(p_institute_id, true);

  v_payload_hash := fee_private.student_payload_hash(jsonb_build_object(
    'student_id', p_student_id,
    'target_batch_id', p_target_batch_id,
    'effective_date', p_effective_date,
    'reason_note', v_reason_note,
    'expected_version', p_expected_version
  ));

  v_cached := fee_private.check_idempotency(p_institute_id, p_request_key, 'reactivate_student', v_payload_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if p_target_batch_id is null then
    raise exception 'Destination batch is required for reactivation' using errcode = '22023';
  end if;
  if p_effective_date is null or not isfinite(p_effective_date) or p_effective_date > v_today then
    raise exception 'Invalid reactivation effective date' using errcode = '23514';
  end if;

  select * into v_student from public.students
    where institute_id = p_institute_id and id = p_student_id
    for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or v_student.version <> p_expected_version then
    raise exception 'Stale student update; reload and retry' using errcode = '40001';
  end if;
  if v_student.active then
    raise exception 'Student is already active' using errcode = '23514';
  end if;
  if p_effective_date < v_student.admitted_on then
    raise exception 'Reactivation date cannot precede admission date (%)' , v_student.admitted_on
      using errcode = '23514';
  end if;
  if v_student.deactivated_on is not null and p_effective_date < v_student.deactivated_on then
    raise exception 'Reactivation date cannot precede deactivation date (%)' , v_student.deactivated_on
      using errcode = '23514';
  end if;

  select max(effective_date) into v_latest_event
  from public.student_enrollment_events
  where institute_id = p_institute_id and student_id = p_student_id
    and event_type in ('transferred', 'deactivated', 'reactivated')
    and effective_date is not null;
  if v_latest_event is not null and p_effective_date < v_latest_event then
    raise exception 'Reactivation date cannot precede latest enrollment transition (%)' , v_latest_event
      using errcode = '23514';
  end if;

  v_from_batch := v_student.batch_id;

  -- Triggers enforce open destination, subscription student limit, AND batch seat capacity atomically.
  update public.students
  set active = true,
      batch_id = p_target_batch_id,
      deactivated_on = null,
      deactivation_reason = null
  where institute_id = p_institute_id and id = p_student_id
  returning * into v_student;

  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, reason_note, actor_id
  )
  values (
    p_institute_id, v_student.id, 'reactivated', v_from_batch, p_target_batch_id,
    p_effective_date, 'reactivated', v_reason_note, auth.uid()
  )
  returning id into v_event_id;

  return fee_private.finish_student_write(p_institute_id,p_request_key,'reactivate_student',
    v_payload_hash,v_student.id,v_event_id);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Bounded Read RPCs (SECURITY INVOKER — RLS enforces tenant membership,
--    expired subscriptions retain read access for exports).
-- ---------------------------------------------------------------------------
create function public.check_student_duplicates(
  p_institute_id uuid,
  p_name text,
  p_mobile text
) returns table (
  id uuid,
  student_id text,
  name text,
  guardian_name text,
  mobile text,
  batch_id uuid,
  active boolean,
  match_kind text
)
language sql stable security invoker set search_path = '' as $$
  with norm as (
    select
      fee_private.normalize_label(coalesce(p_name, '')) as n_name,
      fee_private.normalize_phone(coalesce(p_mobile, '')) as n_phone
  )
  select
    s.id, s.student_id, s.name, s.guardian_name, s.mobile, s.batch_id, s.active,
    case
      when n.n_name <> '' and fee_private.normalize_label(s.name) = n.n_name
        and n.n_phone <> '' and fee_private.normalize_phone(s.mobile) = n.n_phone
        then 'probable_duplicate'
      else 'shared_mobile'
    end as match_kind
  from public.students s cross join norm n
  where s.institute_id = p_institute_id
    and n.n_phone <> ''
    and fee_private.normalize_phone(s.mobile) = n.n_phone
  order by
    case when n.n_name <> '' and fee_private.normalize_label(s.name) = n.n_name then 0 else 1 end,
    s.active desc,
    s.id
  limit 10
$$;

create function public.search_students(
  p_institute_id uuid,
  p_active boolean default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_query text default null,
  p_after_id uuid default null,
  p_limit integer default 25
) returns table (
  id uuid,
  student_id text,
  name text,
  guardian_name text,
  mobile text,
  batch_id uuid,
  class_id uuid,
  session_id uuid,
  batch_name text,
  class_name text,
  admission_number text,
  roll_number text,
  admitted_on date,
  active boolean,
  deactivated_on date,
  version bigint
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select
      nullif(btrim(coalesce(p_query, '')), '') as raw_q,
      lower(regexp_replace(btrim(coalesce(p_query, '')), '([%_\\])', '\\\1', 'g')) as esc_q,
      regexp_replace(coalesce(p_query, ''), '\D', '', 'g') as digits_q,
      greatest(1, least(coalesce(p_limit, 25), 50)) as lim
  )
  select
    s.id, s.student_id, s.name, s.guardian_name, s.mobile,
    s.batch_id, b.class_id, b.session_id, b.name as batch_name, c.name as class_name,
    s.admission_number, s.roll_number, s.admitted_on, s.active, s.deactivated_on, s.version
  from public.students s
  join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  join public.classes c on c.institute_id = b.institute_id and c.session_id = b.session_id and c.id = b.class_id
  cross join q
  where s.institute_id = p_institute_id
    and (p_active is null or s.active = p_active)
    and (p_class_id is null or b.class_id = p_class_id)
    and (p_batch_id is null or s.batch_id = p_batch_id)
    and (p_after_id is null or s.id > p_after_id)
    and (
      q.raw_q is null
      or lower(s.name) like q.esc_q || '%' escape '\'
      or lower(s.student_id) like q.esc_q || '%' escape '\'
      or lower(s.guardian_name) like q.esc_q || '%' escape '\'
      or (s.admission_number is not null and lower(s.admission_number) like q.esc_q || '%' escape '\')
      or (s.roll_number is not null and lower(s.roll_number) like q.esc_q || '%' escape '\')
      or (
        q.raw_q ~ '^[0-9+() -]+$'
        and length(q.digits_q) >= 3
        and fee_private.normalize_phone(s.mobile) like fee_private.normalize_phone(q.digits_q) || '%'
      )
    )
  order by s.id
  limit (select lim from q)
$$;

-- One aggregate query even when the roster exceeds the Data API page limit.
create function public.student_counts(p_institute_id uuid, p_batch_id uuid default null)
returns table (active_count bigint, inactive_count bigint, student_limit integer, batch_capacity integer)
language sql stable security invoker set search_path = '' as $$
  select counts.active_count, counts.inactive_count,
         p.student_limit::integer,b.capacity::integer
  from public.institute_subscriptions t
  join public.subscription_plans p on p.code=t.plan_code
  left join public.batches b on b.institute_id=t.institute_id and b.id=p_batch_id
  cross join lateral (
    select count(*) filter (where s.active) active_count,
           count(*) filter (where not s.active) inactive_count
    from public.students s where s.institute_id=t.institute_id and (p_batch_id is null or s.batch_id=p_batch_id)
  ) counts
  where t.institute_id=p_institute_id and (p_batch_id is null or b.id is not null)
$$;
revoke all on function public.student_counts(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.student_counts(uuid,uuid) to authenticated;

create function public.get_student_profile(
  p_institute_id uuid,
  p_student_id uuid
) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'student', fee_private.student_details(s.institute_id,s.id),
    'batch', jsonb_build_object('id', b.id, 'name', b.name, 'status', b.status),
    'class', jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status),
    'session', jsonb_build_object('id', ses.id, 'name', ses.name, 'kind', ses.kind, 'status', ses.status),
    'events', coalesce((
      select jsonb_agg(to_jsonb(ev) order by ev.effective_date desc nulls last, ev.id desc)
      from (
        select e.id, e.event_type, e.from_batch_id, e.to_batch_id, e.effective_date,
               e.reason_code, e.reason_note, e.actor_id, e.occurred_at
        from public.student_enrollment_events e
        where e.institute_id = s.institute_id and e.student_id = s.id
        order by e.effective_date desc nulls last, e.id desc
        limit 50
      ) ev
    ), '[]'::jsonb)
  )
  from public.students s
  join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  join public.classes c on c.institute_id = b.institute_id and c.session_id = b.session_id and c.id = b.class_id
  join public.academic_sessions ses on ses.institute_id = b.institute_id and ses.id = b.session_id
  where s.institute_id = p_institute_id and s.id = p_student_id
$$;

-- ---------------------------------------------------------------------------
-- 10. Lock down execution grants strictly to authenticated callers
-- ---------------------------------------------------------------------------
revoke all on function public.admit_student(uuid, text, uuid, text, text, text, date, text, text, text, text, text, boolean, text, text, text, date, text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.update_student_profile(uuid, text, uuid, bigint, text, text, text, date, text, text, text, text, boolean, text, text, text, date, text, text, text, text, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.transfer_student_batch(uuid, text, uuid, uuid, date, text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.deactivate_student(uuid, text, uuid, date, text, text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.reactivate_student(uuid, text, uuid, uuid, date, text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.check_student_duplicates(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.search_students(uuid, boolean, uuid, uuid, text, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_student_profile(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function public.admit_student(uuid, text, uuid, text, text, text, date, text, text, text, text, text, boolean, text, text, text, date, text, text, text, text, boolean) to authenticated;
grant execute on function public.update_student_profile(uuid, text, uuid, bigint, text, text, text, date, text, text, text, text, boolean, text, text, text, date, text, text, text, text, text, text[]) to authenticated;
grant execute on function public.transfer_student_batch(uuid, text, uuid, uuid, date, text, bigint) to authenticated;
grant execute on function public.deactivate_student(uuid, text, uuid, date, text, text, bigint) to authenticated;
grant execute on function public.reactivate_student(uuid, text, uuid, uuid, date, text, bigint) to authenticated;
grant execute on function public.check_student_duplicates(uuid, text, text) to authenticated;
grant execute on function public.search_students(uuid, boolean, uuid, uuid, text, uuid, integer) to authenticated;
grant execute on function public.get_student_profile(uuid, uuid) to authenticated;
