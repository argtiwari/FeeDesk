-- Phase 04B.1 — Real Student Management Database & Enrollment Lifecycle test suite
-- Runs after defense.sql inside the disposable PostgreSQL 17/18 cluster (tests/run.sh).

\ir assertions.sql

reset role;
reset request.jwt.claim.sub;

-- ---------------------------------------------------------------------------
-- 1. ACLs, RLS, function security attributes, no photo column
-- ---------------------------------------------------------------------------
select pg_temp.expect(
  not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'students' and column_name ilike '%photo%'
  ),
  'no student photo column introduced in MVP'
);

select pg_temp.expect(
  (select c.relrowsecurity
    and not has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE, REFERENCES')
    and not has_table_privilege('authenticated', c.oid, 'DELETE, TRUNCATE, TRIGGER')
    and not has_table_privilege('authenticated', c.oid, 'SELECT')
    and has_column_privilege('authenticated', c.oid, 'id','SELECT')
    and not has_column_privilege('authenticated', c.oid, 'remarks','SELECT')
    and not has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
   from pg_class c where c.oid = 'public.students'::regclass),
  'students table revokes direct authenticated writes and preserves SELECT RLS'
);

select pg_temp.expect(
  (select c.relrowsecurity
    and not has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE, REFERENCES')
    and not has_table_privilege('authenticated', c.oid, 'DELETE, TRUNCATE, TRIGGER')
    and has_table_privilege('authenticated', c.oid, 'SELECT')
    and not has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
   from pg_class c where c.oid = 'public.student_enrollment_events'::regclass),
  'student_enrollment_events is SELECT-only for authenticated under RLS'
);

select pg_temp.expect(
  count(*) = 5 and bool_and(
    p.prosecdef and pg_get_userbyid(p.proowner)=current_user and coalesce('search_path=""' = any(p.proconfig), false)
    and has_function_privilege('authenticated', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute')
    and not has_function_privilege('service_role', p.oid, 'execute')
  ),
  'five write RPCs are SECURITY DEFINER with empty search_path and restricted execute'
)
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('admit_student','update_student_profile','transfer_student_batch','deactivate_student','reactivate_student');

select pg_temp.expect(
  count(*) = 4 and bool_and(
    not p.prosecdef and pg_get_userbyid(p.proowner)=current_user and coalesce('search_path=""' = any(p.proconfig), false)
    and has_function_privilege('authenticated', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute')
    and not has_function_privilege('service_role', p.oid, 'execute')
  ),
  'four read RPCs are SECURITY INVOKER with empty search_path and restricted execute'
)
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('check_student_duplicates','search_students','get_student_profile','student_counts');

select pg_temp.expect(
  bool_and(not has_function_privilege(r, p.oid, 'execute')),
  'no app role can execute private idempotency or append-only helpers'
)
from pg_proc p cross join unnest(array['anon','authenticated','service_role']) r
where p.pronamespace = 'fee_private'::regnamespace
  and p.proname in ('check_idempotency','finish_student_write','lock_student_write','student_payload_hash','append_only_guard');

-- Append-only guard blocks UPDATE/DELETE even for table owner.
savepoint append_guard;
insert into public.student_enrollment_events(institute_id, student_id, event_type, to_batch_id, reason_code)
select institute_id, id, 'baseline', batch_id, 'test_append_only'
from public.students limit 1;
select id as evt_guard_id from public.student_enrollment_events where reason_code = 'test_append_only' limit 1 \gset
select pg_temp.reject(
  format('update public.student_enrollment_events set reason_code = ''tampered'' where id = %s', :'evt_guard_id'),
  '42501', 'enrollment events reject UPDATE'
);
select pg_temp.reject(
  format('delete from public.student_enrollment_events where id = %s', :'evt_guard_id'),
  '42501', 'enrollment events reject DELETE'
);
rollback to append_guard;

set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.expect(not exists(select from student_counts('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))
  and not exists(select from search_students('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')), 'suspended directory and counts denied');
reset role;
reset request.jwt.claim.sub;
-- Restore Accountant B active & keep Institute B subscription active for lifecycle tests.
set role service_role;
update public.institute_memberships set status = 'active'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    and user_id = lpad('3', 32, '0')::uuid;
reset role;

-- ---------------------------------------------------------------------------
-- 2. Full student admission, sibling shared mobile, duplicate guard & idempotency
-- ---------------------------------------------------------------------------
\set a aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
\set b bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

-- Full lifecycle runs inside a savepoint so Institute B fixture counts stay clean for run.sh races!
savepoint life_b;

select (public.admit_student(
  p_institute_id := :'b',
  p_request_key := 'req-admit-full-0001',
  p_batch_id := :'b',
  p_name := 'Aarav Singh',
  p_guardian_name := 'Rakesh Singh',
  p_mobile := '+91 98765 43210',
  p_admitted_on := current_date - 10,
  p_student_id := 'HFA-9001',
  p_guardian_relation := 'Father',
  p_father_name := 'Rakesh Singh',
  p_mother_name := 'Meera Singh',
  p_alternate_mobile := '9811100022',
  p_whatsapp_same := false,
  p_whatsapp_mobile := '9811100033',
  p_admission_number := 'ADM-2026-09',
  p_roll_number := 'R-09',
  p_date_of_birth := '2012-05-14'::date,
  p_gender := 'Male',
  p_previous_school := 'City Public School',
  p_address := 'Sector 62, Noida',
  p_remarks := 'Trial player'
)) as r_full \gset
select (:'r_full'::jsonb->'student'->>'id')::uuid as aarav_id \gset
select pg_temp.expect(
  (:'r_full'::jsonb->>'replayed') = 'false'
  and (:'r_full'::jsonb->'student'->>'student_id') = 'HFA-9001'
  and (:'r_full'::jsonb->'student'->>'mobile') = '9876543210'
  and (:'r_full'::jsonb->'student'->>'whatsapp_mobile') = '9811100033'
  and (:'r_full'::jsonb->'student'->>'admission_number') = 'ADM-2026-09'
  and (:'r_full'::jsonb->'student'->>'version')::bigint = 1,
  'full student admission persists normalized fields and imported code'
);

-- Exact idempotent replay returns replayed=true without creating a second student or event.
select pg_temp.expect(
  (public.admit_student(
    p_institute_id := :'b',
    p_request_key := 'req-admit-full-0001',
    p_batch_id := :'b',
    p_name := 'Aarav Singh',
    p_guardian_name := 'Rakesh Singh',
    p_mobile := '+91 98765 43210',
    p_admitted_on := current_date - 10,
    p_student_id := 'HFA-9001',
    p_guardian_relation := 'Father',
    p_father_name := 'Rakesh Singh',
    p_mother_name := 'Meera Singh',
    p_alternate_mobile := '9811100022',
    p_whatsapp_same := false,
    p_whatsapp_mobile := '9811100033',
    p_admission_number := 'ADM-2026-09',
    p_roll_number := 'R-09',
    p_date_of_birth := '2012-05-14'::date,
    p_gender := 'Male',
    p_previous_school := 'City Public School',
    p_address := 'Sector 62, Noida',
    p_remarks := 'Trial player'
  )->>'replayed') = 'true',
  'exact idempotency replay succeeds without duplicate'
);

-- Same request key with DIFFERENT payload MUST fail with 22023.
select pg_temp.reject(
  format($q$select public.admit_student(%L,'req-admit-full-0001',%L,'Different Name','Rakesh','9876543210')$q$, :'b', :'b'),
  '22023', 'conflicting idempotency key reuse rejected'
);

-- Legitimate sibling sharing EXACT same mobile (different name) succeeds silently!
select (public.admit_student(
  p_institute_id := :'b',
  p_request_key := 'req-admit-sibling-01',
  p_batch_id := :'b',
  p_name := 'Ananya Singh',
  p_guardian_name := 'Rakesh Singh',
  p_mobile := '9876543210',
  p_admitted_on := current_date - 5,
  p_student_id := 'HFA-9002'
)) as r_sib \gset
select pg_temp.expect(
  (:'r_sib'::jsonb->'student'->>'name') = 'Ananya Singh',
  'sibling sharing guardian mobile admitted without duplicate error'
);

-- Probable duplicate (same normalized name + phone) blocked until explicit confirmation!
select pg_temp.reject(
  format($q$select public.admit_student(%L,'req-dup-block-0001',%L,'  aarav   SINGH ','Rakesh Singh','09876543210',current_date,'HFA-9003')$q$, :'b', :'b'),
  'P0001', 'probable duplicate rejected without explicit confirmation'
);
select pg_temp.expect(
  (select array_agg(student_id || ':' || match_kind order by student_id)
   from public.check_student_duplicates(:'b', '  aarav singh ', '+91 98765 43210'))
  = array['CAP-0001:shared_mobile', 'HFA-9001:probable_duplicate', 'HFA-9002:shared_mobile'],
  'check_student_duplicates returns exact probable_duplicate and shared_mobile records'
);
select pg_temp.expect(
  (select match_kind = 'probable_duplicate' from public.check_student_duplicates(:'b', 'aarav singh', '9876543210') where student_id = 'HFA-9001'),
  'duplicate match classified accurately'
);
-- Explicit confirmation allows legitimate same-name admission.
select (public.admit_student(
  p_institute_id := :'b',
  p_request_key := 'req-dup-allow-0001',
  p_batch_id := :'b',
  p_name := 'Aarav Singh',
  p_guardian_name := 'Rakesh Singh',
  p_mobile := '9876543210',
  p_admitted_on := current_date,
  p_student_id := 'HFA-9003',
  p_confirm_duplicate := true
)) as r_dup_ok \gset
select pg_temp.expect(
  (:'r_dup_ok'::jsonb->'student'->>'student_id') = 'HFA-9003',
  'explicitly confirmed duplicate succeeds'
);

-- ---------------------------------------------------------------------------
-- 3. Profile editing, optimistic locking (version), date rules & Accountant guard
-- ---------------------------------------------------------------------------
-- Stale version MUST fail with 40001.
select pg_temp.reject(
  format($q$select public.update_student_profile(%L,'req-upd-stale-0001',%L,99,'Aarav Singh','Rakesh Singh','9876543210',current_date-10)$q$, :'b', :'aarav_id'),
  '40001', 'stale student update version rejected'
);

savepoint preservation;
select pg_temp.expect(
  (update_student_profile(:'b','omit-fields-test',:'aarav_id',1,'Aarav Singh','Rakesh Singh','9876543210',current_date-10,
    p_address=>null,p_whatsapp_mobile=>null)->'student') - 'version' - 'updated_at'
    = (:'r_full'::jsonb->'student') - 'version' - 'updated_at',
  'omitted and null profile fields preserve all registered information');
rollback to preservation;
select (public.update_student_profile(
  p_institute_id := :'b',
  p_request_key := 'req-upd-ok-00001',
  p_student_id := :'aarav_id',
  p_expected_version := 1,
  p_name := 'Aarav Singh',
  p_guardian_name := 'Rakesh Singh',
  p_mobile := '9876543210',
  p_admitted_on := current_date - 10,
  p_roll_number := 'R-12',
  p_clear_fields := array['previous_school'],
  p_reason_note := 'Corrected roll number'
)) as r_upd \gset
select pg_temp.expect(
  (:'r_upd'::jsonb->'student'->>'version')::bigint = 2
  and (:'r_upd'::jsonb->'student'->>'admission_number') = 'ADM-2026-09'
  and (:'r_upd'::jsonb->'student'->>'roll_number') = 'R-12'
  and (:'r_upd'::jsonb->'student'->>'previous_school') is null,
  'profile update increments version, saves fields, and clears only requested field'
);

-- Create second batch to test transfer, deactivation, reactivation & backdating.
select (public.create_batch(:'b', :'b', :'b', 'Evening Transfer', false, array['Mon','Wed'], '17:00'::time, '18:00'::time, 5, null)).id as tr_batch \gset

-- Backdated transfer before admitted_on rejected.
select pg_temp.reject(
  format($q$select public.transfer_student_batch(%L,'req-tr-bad-date-01',%L,%L,current_date-20,'Too early',p_expected_version=>2)$q$, :'b', :'aarav_id', :'tr_batch'),
  '23514', 'transfer before admission date rejected'
);

-- Valid transfer updates batch_id, increments version, logs event with from/to batch IDs.
select (public.transfer_student_batch(
  :'b', 'req-tr-ok-000001', :'aarav_id', :'tr_batch', current_date - 5, 'Preferred evening slot', 2
)) as r_tr \gset
select pg_temp.expect(
  (:'r_tr'::jsonb->'student'->>'batch_id')::uuid = :'tr_batch'
  and (:'r_tr'::jsonb->'student'->>'version')::bigint = 3,
  'active transfer moves student and bumps version'
);

-- Cannot transfer to same batch (no-op).
select pg_temp.reject(
  format($q$select public.transfer_student_batch(%L,'req-tr-noop-0001',%L,%L,current_date,'Same',p_expected_version=>3)$q$, :'b', :'aarav_id', :'tr_batch'),
  '22023', 'transfer to current batch rejected'
);

-- Cannot deactivate with date earlier than latest transfer!
select pg_temp.reject(
  format($q$select public.deactivate_student(%L,'req-deact-bad-001',%L,current_date-6,'relocated','Too early',p_expected_version=>3)$q$, :'b', :'aarav_id'),
  '23514', 'deactivation before latest transfer rejected'
);
-- Cannot deactivate without reason.
select pg_temp.reject(
  format($q$select public.deactivate_student(%L,'req-deact-norsn-1',%L,current_date,'   ',p_expected_version=>3)$q$, :'b', :'aarav_id'),
  '22023', 'deactivation requires non-empty reason'
);

select (public.deactivate_student(
  :'b', 'req-deact-ok-0001', :'aarav_id', current_date - 2, 'relocated', 'Moved to Gurgaon', 3
)) as r_deact \gset
select pg_temp.expect(
  (:'r_deact'::jsonb->'student'->>'active') = 'false'
  and (:'r_deact'::jsonb->'student'->>'deactivation_reason') = 'Moved to Gurgaon',
  'deactivation preserves history and records reason/date'
);

-- Inactive student cannot be transferred directly; must use reactivation!
select pg_temp.reject(
  format($q$select public.transfer_student_batch(%L,'req-tr-inact-0001',%L,%L,current_date,'Move inactive',p_expected_version=>4)$q$, :'b', :'aarav_id', :'b'),
  '23514', 'inactive student cannot be transferred'
);
-- Reactivation before deactivation date rejected.
select pg_temp.reject(
  format($q$select public.reactivate_student(%L,'req-re-bad-00001',%L,%L,current_date-3,'Too early',p_expected_version=>4)$q$, :'b', :'aarav_id', :'b'),
  '23514', 'reactivation before deactivation date rejected'
);
-- Valid reactivation back into original open batch succeeds.
select (public.reactivate_student(
  :'b', 'req-re-ok-000001', :'aarav_id', :'b', current_date, 'Returned to Noida', 4
)) as r_re \gset
select pg_temp.expect(
  (:'r_re'::jsonb->'student'->>'active') = 'true'
  and (:'r_re'::jsonb->'student'->>'deactivated_on') is null
  and (:'r_re'::jsonb->'student'->>'student_id') = 'HFA-9001',
  'reactivation restores active state and preserves permanent student_id'
);

-- Verify complete enrollment history & absence of PII in event rows.
select pg_temp.expect(
  (select count(*) = 5 from public.student_enrollment_events where student_id = :'aarav_id')
  and not exists (
    select 1 from public.student_enrollment_events
    where student_id = :'aarav_id'
      and coalesce(reason_note, '') ~ 'Aarav|Rakesh|9876543210|Sector 62'
  ),
  'enrollment events capture all 5 transitions without PII leakage'
);

-- Bounded search & profile read RPCs.
select pg_temp.expect(
  (select count(*) >= 1 from public.search_students(:'b', true, null, null, 'ADM-2026', null, 100))
  and (select count(*) = 1 from public.search_students(:'b', true, null, null, 'R-12', null, 10))
  and (select count(*) = 1 from public.search_students(:'b', true, null, null, 'HFA-9001', null, 10))
  and (select jsonb_array_length(public.get_student_profile(:'b', :'aarav_id')->'events') = 5),
  'search_students and get_student_profile return expected records and history'
);

\ir student_review.sql

-- Accountant B permissions: admit auto ID allowed, explicit student_id & lifecycle RPCs denied!
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.reject(
  format($q$select public.admit_student(%L,'req-acct-code-001',%L,'Code Attempt','Parent','9800001122',current_date,'IMP-1')$q$, :'b', :'b'),
  '42501', 'accountant cannot supply imported student_id'
);
select pg_temp.reject(
  format($q$select public.update_student_profile(%L,'req-acct-upd-0001',%L,5,'Hack','Parent','9876543210',current_date-10)$q$, :'b', :'aarav_id'),
  '42501', 'accountant cannot edit student profile'
);
select pg_temp.reject(
  format($q$select public.transfer_student_batch(%L,'req-acct-tr-00001',%L,%L,current_date,'Hack')$q$, :'b', :'aarav_id', :'tr_batch'),
  '42501', 'accountant cannot transfer student'
);
select pg_temp.reject(
  format($q$select public.deactivate_student(%L,'req-acct-de-00001',%L,current_date,'hack')$q$, :'b', :'aarav_id'),
  '42501', 'accountant cannot deactivate student'
);
select pg_temp.reject(
  format($q$select public.reactivate_student(%L,'req-acct-re-00001',%L,%L,current_date)$q$, :'b', :'aarav_id', :'b'),
  '42501', 'accountant cannot reactivate student'
);

-- Cross-institute read isolation via read RPCs.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select pg_temp.expect(
  (select count(*) = 0 from public.search_students(:'b', null, null, null, null, null, 50))
  and (select count(*) = 0 from public.check_student_duplicates(:'b', 'Aarav Singh', '9876543210'))
  and public.get_student_profile(:'b', :'aarav_id') is null,
  'Admin A cannot search, duplicate-check or read Institute B profile'
);

-- Active transfer at FULL institute plan capacity (49/49 on Free Institute A) succeeds!
-- After access.sql, Institute A has 48 active students; fill the 49th seat inside savepoint first.
select public.admit_student(:'a', 'req-a-fill-49-01', :'a', 'Seat 49', 'Parent', '9800004949', current_date, 'FILL-49');
select pg_temp.expect(
  (select count(*)=50 from search_students(:'a',p_limit=>500))
  and (select active_count=49 and inactive_count=3 and student_limit=49 from student_counts(:'a')),
  'directory cap and unpaginated active and inactive totals');
select pg_temp.expect(
  (select count(*) = 49 from public.students where institute_id = :'a' and active),
  'Institute A filled to 49/49 Free plan limit before transfer'
);
select (public.create_batch(:'a', :'a', :'a', 'Overflow Transfer', false, null, null, null, 5, null)).id as a_tr_batch \gset
select id as a_stu_id,version as a_ver from public.students where institute_id = :'a' and active order by id limit 1 \gset
select (public.transfer_student_batch(:'a', 'req-a-full-tr-001', :'a_stu_id', :'a_tr_batch', current_date, 'Full plan transfer',p_expected_version=>:'a_ver')) as r_a_tr \gset
select pg_temp.expect(
  (select active_count=1 and batch_capacity=5 from student_counts(:'a',:'a_tr_batch'))
  and (select active_count=49 and inactive_count=3 from student_counts(:'a')),
  'transfer consumes only a destination seat');
select pg_temp.expect(
  (select count(*) = 49 from public.students where institute_id = :'a' and active)
  and (:'r_a_tr'::jsonb->'student'->>'batch_id')::uuid = :'a_tr_batch',
  'active transfer succeeds at 49/49 full institute plan capacity without changing count'
);

rollback to life_b;

-- Restore Accountant B back to suspended for run.sh's concurrent accountants race.
reset role;
reset request.jwt.claim.sub;
set role service_role;
update public.institute_memberships set status = 'suspended'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    and user_id = lpad('3', 32, '0')::uuid;
reset role;
