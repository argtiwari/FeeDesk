-- Phase 05B.1 — Sessions, Classes & Batches test suite
-- Runs after access.sql inside the disposable PostgreSQL 17 cluster (tests/run.sh).
-- Verifies hierarchy constraints, normalized uniqueness, backfill preservation,
-- role/tenant/term authorization, archive/restore guards, capacity enforcement,
-- future-session admission blocking, rollback atomicity, and audit snapshots.

\ir assertions.sql

reset role;
reset request.jwt.claim.sub;

-- ---------------------------------------------------------------------------
-- 1. Post-migration fixture relationships. upgrade.sql tests the actual backfill.
-- ---------------------------------------------------------------------------
select pg_temp.expect(
  not exists (
    select 1 from public.batches b
    left join public.classes c
      on c.institute_id = b.institute_id
     and c.session_id = b.session_id
     and c.id = b.class_id
    where c.id is null
  ),
  'all batches linked to matching tenant+session class'
);

-- Direct parent reassignment blocked even for superuser trigger guard.
select pg_temp.reject(
  $q$update public.batches set session_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
     where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$q$,
  '23514',
  'immutable batch parent session'
);
select pg_temp.reject(
  $q$update public.batches set class_id = gen_random_uuid()
     where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$q$,
  '23514',
  'immutable batch parent class'
);
select pg_temp.reject(
  $q$update public.classes set session_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
     where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$q$,
  '23514',
  'immutable class parent session'
);

-- Invalid weekdays (duplicates, unknown, empty, null element) & time ranges rejected.
select pg_temp.reject(
  $q$insert into public.batches(institute_id,session_id,class_id,name,days)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','DupDays',array['Mon','Mon'])$q$,
  '23514',
  'reject duplicate weekdays'
);
select pg_temp.reject(
  $q$insert into public.batches(institute_id,session_id,class_id,name,days)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','BadDay',array['Funday'])$q$,
  '23514',
  'reject unknown weekday'
);
select pg_temp.reject(
  $q$insert into public.batches(institute_id,session_id,class_id,name,days)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','NullDay',array['Mon',null])$q$,
  '23514',
  'reject null element in weekdays'
);
select pg_temp.reject(
  $q$insert into public.batches(institute_id,session_id,class_id,name,start_time,end_time)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','BadTime','18:00','17:00')$q$,
  '23514',
  'reject end_time <= start_time'
);
select pg_temp.reject(
  $q$insert into public.batches(institute_id,session_id,class_id,name,start_time)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','HalfTime','09:00')$q$,
  '23514',
  'reject half-specified time range'
);

-- Restore Institute B's accountant to active for permission tests below.
set role service_role;
update public.institute_memberships set status = 'active'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    and user_id = lpad('3', 32, '0')::uuid;
reset role;

-- ---------------------------------------------------------------------------
-- 2. Anonymous, missing JWT, and direct DML privilege denial
-- ---------------------------------------------------------------------------
set role anon;
select pg_temp.reject('select * from public.classes', '42501', 'anon cannot read classes');
select pg_temp.reject(
  $q$select public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','X','ongoing',null,null)$q$,
  '42501',
  'anon cannot call create_session'
);
reset role;

set role authenticated;
reset request.jwt.claim.sub;
select pg_temp.expect((select count(*) = 0 from public.classes), 'missing JWT sees no classes');
select pg_temp.reject(
  $q$select public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','X','ongoing',null,null)$q$,
  '42501',
  'missing JWT denied create_session'
);

-- Direct INSERT/UPDATE/DELETE revoked for authenticated on sessions, classes & batches.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select pg_temp.reject(
  $q$insert into public.academic_sessions(institute_id,name,kind)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Bypass','ongoing')$q$,
  '42501', 'direct session insert revoked'
);
select pg_temp.reject(
  $q$update public.academic_sessions set name='Bypass'$q$,
  '42501', 'direct session update revoked'
);
select pg_temp.reject(
  $q$insert into public.classes(institute_id,session_id,name)
     values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Bypass')$q$,
  '42501', 'direct class insert revoked'
);
select pg_temp.reject(
  $q$update public.batches set name='Bypass'$q$,
  '42501', 'direct batch update revoked'
);
select pg_temp.reject('delete from public.classes', '42501', 'class delete revoked');

-- ---------------------------------------------------------------------------
-- 3. Admin A: dated, ongoing, future sessions; normalized uniqueness; classes;
--    atomic class + default batch creation; rollback on failure
-- ---------------------------------------------------------------------------
select pg_temp.reject(
  $q$select public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Bad Ongoing','ongoing','2026-04-01',null)$q$,
  '23514', 'ongoing session rejects dates'
);
select pg_temp.reject(
  $q$select public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Bad Dated','dated','2026-04-01',null)$q$,
  '23514', 'dated session requires both dates'
);
select pg_temp.reject(
  $q$select public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','  spring  ','ongoing',null,null)$q$,
  '23505', 'normalized duplicate session name rejected'
);

-- Ongoing year-round session succeeds.
select (public.create_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Ongoing Year-Round','ongoing',null,null)).id as ongoing_id \gset
-- Future dated session can be created, but student admissions remain closed until starts_on.
select (public.create_session(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'Future 2099',
  'dated',
  '2099-04-01'::date,
  '2100-03-31'::date
)).id as future_id \gset

-- Atomic class + default batch creation.
select (public.create_class(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  :'ongoing_id',
  'Senior Youth',
  'Rolling academy squad',
  400000,
  true,
  'Main batch'
)).id as ongoing_cls_id \gset
select pg_temp.expect(
  (select count(*) = 1 from public.batches
   where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
     and class_id = :'ongoing_cls_id'
     and is_default
     and status = 'active'),
  'create_class creates default batch atomically'
);

-- Atomic rollback: invalid default batch name rolls back the class insert too!
select pg_temp.reject(
  format(
    $q$select public.create_class(
         'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
         %L::uuid,
         'Rollback Class',
         null,
         250000,
         true,
         'X'
       )$q$,
    :'ongoing_id'
  ),
  '23514',
  'invalid default batch rejects class creation atomically'
);
select pg_temp.expect(
  not exists (select 1 from public.classes where name = 'Rollback Class'),
  'rolled-back class was not persisted'
);

-- Normalized duplicate class name in same session rejected; same name allowed in another session.
select pg_temp.reject(
  format(
    $q$select public.create_class('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', %L::uuid, '  senior   youth ')$q$,
    :'ongoing_id'
  ),
  '23505',
  'normalized duplicate class name rejected in same session'
);
select (public.create_class(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  :'future_id',
  'Senior Youth',
  'Future term squad',
  450000,
  true,
  'Main batch'
)).id as future_cls_id \gset

-- Cross-session mismatch rejected when creating a batch.
select pg_temp.reject(
  format(
    $q$select public.create_batch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', %L::uuid, %L::uuid, 'Mismatch')$q$,
    :'ongoing_id', :'future_cls_id'
  ),
  '23503',
  'cross-session class/batch link rejected'
);

-- Maximum one active default batch per class.
select pg_temp.reject(
  format(
    $q$select public.create_batch('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', %L::uuid, %L::uuid, 'Second Default', true)$q$,
    :'ongoing_id', :'ongoing_cls_id'
  ),
  '23505',
  'second active default batch rejected in same class'
);

-- Create capped batch in ongoing session & verify fee override + weekday validation.
select (public.create_batch(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  :'ongoing_id',
  :'ongoing_cls_id',
  'Weekend Clinic',
  false,
  array['Sat','Sun'],
  '08:00'::time,
  '09:30'::time,
  2,
  350000
)).id as clinic_batch_id \gset

-- Future session blocks active student admission until starts_on.
select id as future_batch_id from public.batches
  where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and class_id = :'future_cls_id' \gset
select pg_temp.reject(
  format(
    $q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','cls-late-00001',%L::uuid,'Too Early','Parent','9876543210')$q$,
    :'future_batch_id'
  ),
  '23514',
  'future dated session blocks admission before starts_on'
);

-- ---------------------------------------------------------------------------
-- 4. Archive & restore guards (never silent deactivation or child reopening)
-- ---------------------------------------------------------------------------
-- Cannot archive session, class, or batch containing active students.
select pg_temp.reject(
  $q$select public.set_session_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','archived')$q$,
  '23514', 'cannot archive session with active students'
);
select pg_temp.reject(
  $q$select public.set_class_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','archived')$q$,
  '23514', 'cannot archive class with active students'
);
select pg_temp.reject(
  $q$select public.set_batch_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','archived')$q$,
  '23514', 'cannot archive batch with active students'
);

-- Empty clinic batch can be archived, parent class & session archived, then restored.
select public.set_batch_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'clinic_batch_id', 'archived');
select public.set_class_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'ongoing_cls_id', 'archived');
select public.set_session_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'ongoing_id', 'archived');

-- Cannot restore batch under archived class/session, nor class under archived session.
select pg_temp.reject(
  format($q$select public.set_batch_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', %L::uuid, 'active')$q$, :'clinic_batch_id'),
  '23514', 'cannot restore batch under archived parent'
);
select pg_temp.reject(
  format($q$select public.set_class_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', %L::uuid, 'active')$q$, :'ongoing_cls_id'),
  '23514', 'cannot restore class under archived session'
);

-- Restoring session & class MUST NOT silently reopen archived child batch.
select public.set_session_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'ongoing_id', 'active');
select public.set_class_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'ongoing_cls_id', 'active');
select pg_temp.expect(
  (select status = 'archived' from public.batches where id = :'clinic_batch_id'),
  'restoring parents does not reopen archived child batch'
);

-- Cannot admit into archived batch even though class & session are active.
select pg_temp.reject(
  format(
    $q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','cls-arch-00001',%L::uuid,'Closed Batch','Parent','9876543210')$q$,
    :'clinic_batch_id'
  ),
  '23514',
  'archived batch rejects active admission'
);

-- Restore clinic batch cleanly for capacity tests below.
select public.set_batch_status('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'clinic_batch_id', 'active');

-- ---------------------------------------------------------------------------
-- 5. Cross-institute isolation & Accountant permissions (Institute B)
-- ---------------------------------------------------------------------------
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect(
  (select count(*) = 1 from public.classes)
  and not exists (select 1 from public.classes where institute_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  'Admin B sees only own classes'
);
select pg_temp.reject(
  $q$select public.create_class('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Cross')$q$,
  '42501', 'Admin B cannot create class in Institute A'
);

-- Identical class name allowed in Institute B!
select (public.create_class(
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'Senior Youth',
  'Institute B squad',
  350000,
  true,
  'Main batch'
)).id as b_cls_id \gset
select (public.create_batch(
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  :'b_cls_id',
  'Cap Two',
  false,
  array['Mon','Wed','Fri'],
  '16:00'::time,
  '17:30'::time,
  2,
  null
)).id as b_cap_batch_id \gset

-- Accountant B can READ sessions, classes & batches, and admit into active capped batch,
-- but CANNOT manage classes/batches.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.expect(
  (select count(*) >= 2 from public.classes) and (select count(*) >= 2 from public.batches),
  'Accountant B reads permitted admission destinations'
);
select pg_temp.reject(
  $q$select public.create_class('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Nope')$q$,
  '42501', 'Accountant B cannot create class'
);
select pg_temp.reject(
  format($q$select public.set_batch_status('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', %L::uuid, 'archived')$q$, :'b_cap_batch_id'),
  '42501', 'Accountant B cannot archive batch'
);

-- Admit 1 student into Cap Two using an explicit imported code so Institute B's
-- STU-0004/0005 sequence remains untouched for run.sh's concurrent numbering test.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','cls-cap-000001',:'b_cap_batch_id','Cap Seat 1','Parent','9876543210',current_date,'CAP-0001');

-- Admin B cannot set non-positive capacity, nor shrink capacity below active count.
select pg_temp.reject(
  format(
    $q$select public.update_batch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', %L::uuid, 'Cap Two', false, null, null, null, 0, null)$q$,
    :'b_cap_batch_id'
  ),
  '23514', 'capacity must be positive'
);
-- Fill second seat temporarily, verify shrinking below 2 and 3rd admission are rejected, then deactivate CAP-0002
-- so Cap Two stays at 1/2 for run.sh's concurrent last-seat batch race.
select pg_temp.reject(format($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  'cls-atomic-'||i,%L,'Overflow '||i,'Parent','9876543210',current_date,'OVF-'||i)
  from generate_series(1,2) i$q$, :'b_cap_batch_id'),
  '23514','multi-row admission cannot exceed batch capacity');
select pg_temp.expect((select count(*)=1 from students where batch_id=:'b_cap_batch_id' and active),
  'failed multi-row admission rolled back cleanly');
select (public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','cls-cap-000002',:'b_cap_batch_id','Cap Seat 2','Parent','9876543211',current_date,'CAP-0002')->'student'->>'id')::uuid as cap2_id \gset
select pg_temp.reject(
  format(
    $q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','cls-cap-ovf-01',%L::uuid,'Overflow','Parent','9876543212',current_date,'OVF-1')$q$,
    :'b_cap_batch_id'
  ),
  '23514', 'admission cannot exceed batch capacity'
);
select pg_temp.expect(
  (select count(*) = 2 from public.students where batch_id = :'b_cap_batch_id' and active),
  'failed admission over batch capacity rolled back cleanly'
);
select pg_temp.reject(
  format(
    $q$select public.update_batch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', %L::uuid, 'Cap Two', false, null, null, null, 1, null)$q$,
    :'b_cap_batch_id'
  ),
  '23514', 'cannot shrink batch capacity below active enrollment'
);
select public.deactivate_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','cls-cap-de-001',:'cap2_id',current_date,'paused','Keep 1/2 for race',p_expected_version=>1);

-- Expired subscription blocks class/batch RPC mutations while retaining reads.
reset role;
reset request.jwt.claim.sub;
set role service_role;
update public.institute_subscriptions
  set starts_at = now() - interval '2 months', expires_at = now() - interval '1 day'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) >= 2 from public.classes), 'expired term retains class reads');
select pg_temp.reject(
  $q$select public.create_class('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Expired')$q$,
  '42501', 'expired term blocks create_class'
);
reset role;
reset request.jwt.claim.sub;
set role service_role;
update public.institute_subscriptions
  set starts_at = now(), expires_at = now() + interval '1 year'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
reset role;

-- Audit snapshots captured non-PII class/batch operational state (checked as Admin A).
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select pg_temp.expect(
  exists (
    select 1 from public.audit_logs
    where entity = 'classes'
      and new_state::jsonb ? 'status'
      and new_state::jsonb->>'monthly_fee_paise' = '400000'
  ),
  'classes audit log captures non-PII status and fee preview'
);
reset role;
reset request.jwt.claim.sub;

-- Restore Accountant B back to suspended to match access.sql's post-state
-- expected by run.sh's concurrent accountants race on Starter (limit = 1).
set role service_role;
update public.institute_memberships set status = 'suspended'
  where institute_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
    and user_id = lpad('3', 32, '0')::uuid;
reset role;
