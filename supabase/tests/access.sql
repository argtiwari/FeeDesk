create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'Failed: %', label; end if;
  raise notice 'PASS %', label;
end $$;
create function pg_temp.reject(statement text, state text, label text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then raise; end if;
    raise notice 'PASS %', label;
    return;
  end;
  raise exception 'Unexpected success: %', label;
end $$;

insert into auth.users select lpad(i::text,32,'0')::uuid from generate_series(1,7) i;
set role service_role;
insert into profiles select lpad(i::text,32,'0')::uuid, 'Operator ' || i from generate_series(1,7) i;
insert into institutes (id,name) values
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Fictional A'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Fictional B');
insert into institute_subscriptions (institute_id,plan_code,billing_interval,expires_at)
  select id, case when name='Fictional A' then 'free' else 'starter' end,
    case when name='Fictional A' then 'free' else 'monthly' end,
    case when name='Fictional B' then now() + interval '1 month' end from institutes;
insert into institute_memberships
  select id, lpad(i::text,32,'0')::uuid, case when i=3 then 'accountant' else 'admin' end, 'active'
  from institutes cross join generate_series(1,3) i where (i=1) = (name='Fictional A');
select pg_temp.reject($q$update institute_subscriptions set plan_code='free', billing_interval='free', expires_at=null where plan_code='starter'$q$,
  '23514','downgrade cannot strand an accountant');
select pg_temp.reject($q$insert into institute_memberships select institute_id,lpad('4',32,'0')::uuid,'admin','active'
  from institute_subscriptions where plan_code='free'$q$, '23514','second admin');
insert into institute_memberships select institute_id,lpad('4',32,'0')::uuid,'accountant','pending'
  from institute_subscriptions where plan_code='free';
select pg_temp.reject($q$update institute_memberships set status='active' where status='pending'$q$,
  '23514','Free accountant activation');
select pg_temp.reject('select * from students','42501','service role lacks default student access');
reset role;

insert into academic_sessions select id,id,'Spring',current_date-30,current_date+30 from institutes;
insert into classes (institute_id,id,session_id,name) select id,id,id,'General' from institutes;
insert into batches (institute_id,id,session_id,class_id,name,is_default) select id,id,id,id,'Morning',true from institutes;
set role anon;
select pg_temp.reject('select * from students','42501','anonymous read');
select pg_temp.reject('insert into students default values','42501','anonymous write');
select pg_temp.reject('select * from subscription_plans','42501','anonymous catalog');
reset role;

set role authenticated;
select pg_temp.expect((select count(*)=0 from institutes),'missing JWT');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-b-s1-0000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Student B','Guardian','9000000000',current_date,'S1');
select pg_temp.expect((select count(*)=1 from students),'B admission');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select count(*)=0 from students) and (select count(*)=1 from batches)
  and (select count(*)=1 from institutes) and (select count(*)=1 from profiles),'A cannot read B');
select pg_temp.reject($q$update students set active=false$q$,'42501','direct student update revoked');
select pg_temp.reject($q$insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'S2','Other','Guardian','9000000000',id from (values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid)) b(id)$q$,
  '42501','direct student insert revoked');
select pg_temp.reject($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-cross-000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Other','Guardian','9000000000')$q$,
  '42501','A cannot admit into B');
select pg_temp.reject($q$insert into batches(institute_id,session_id,name)
  select id,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bad' from institutes$q$,'42501','direct batch insert revoked');
select pg_temp.reject($q$select public.create_batch(id,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',id,'Bad') from institutes$q$,
  '23503','foreign session');
select pg_temp.reject($q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-for-batch-01','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bad','Guardian','9000000000')$q$,
  '23503','foreign batch');
reset role;
reset request.jwt.claim.sub;
-- Seed 49 active + 1 inactive (S50) as superuser fixture for Free plan cap assertions.
insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id,active)
  select id,'S'||i,'A '||i,'Guardian','9000000000',id,i<=49 from batches cross join generate_series(1,50) i where institute_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select count(*)=50 and count(*) filter(where active)=49 from students),'inactive history excluded');
select pg_temp.reject($q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-dup-code-001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Duplicate','Guardian','9000000000',current_date,'s1')$q$,
  '23505','duplicate student code');
select pg_temp.reject($q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-extra-000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Extra','Guardian','9000000000',current_date,'EXTRA')$q$,
  '23514','50th active admission');
select id as s49_id from students where student_id='S49' \gset
select id as s50_id from students where student_id='S50' \gset
select pg_temp.reject(format($q$select public.reactivate_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-re50-fail-01',%L,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',current_date,p_expected_version=>1)$q$,:'s50_id'),
  '23514','reactivation at limit');
select public.deactivate_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-de49-ok-0001',:'s49_id',current_date,'paused','Free seat',p_expected_version=>1);
select public.reactivate_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-re50-ok-0001',:'s50_id','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',current_date,'Returned',p_expected_version=>1);
select pg_temp.expect((select active from students where student_id='S50'),'reactivation after deactivation');
select public.deactivate_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-de50-ok-0001',:'s50_id',current_date,'paused','Done',p_expected_version=>2);
select pg_temp.expect((select count(*)=53 from audit_logs where entity='students'),'admin sees only own audit events');
select pg_temp.reject('delete from students','42501','preserve history');
select pg_temp.reject('update audit_logs set operation=null','42501','audit tampering');
select pg_temp.reject('delete from audit_logs','42501','audit deletion');
select pg_temp.reject('insert into audit_logs default values','42501','audit forgery');
select pg_temp.reject($q$update institute_subscriptions set plan_code='growth'$q$,'42501','admin self-upgrade');
select pg_temp.reject($q$update institute_memberships set status='active'$q$,'42501','admin approval');
select pg_temp.reject('select fee_private.reserve_capacity()','42501','private trigger function');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.expect((select count(*)=1 and bool_and(active) from students)
  and (select count(*)=0 from audit_logs),'accountant reads B only');
select pg_temp.reject($q$update students set active=false$q$,'42501','accountant direct edit denied');
select pg_temp.reject($q$update institute_memberships set role='admin'$q$,'42501','accountant escalation');
select pg_temp.reject('update subscription_plans set student_limit=999','42501','catalog mutation');
reset role;
reset request.jwt.claim.sub;
set role service_role;
update institute_memberships set status='suspended' where user_id=lpad('3',32,'0')::uuid;
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.expect((select count(*)=0 from students) and (select count(*)=0 from institute_memberships),
  'suspension removes tenant access');

reset role;
reset request.jwt.claim.sub;
set role service_role;
update institute_subscriptions set plan_code='growth' where plan_code='starter';
update institute_memberships set status='active' where status='suspended';
insert into institute_memberships
  select institute_id,lpad(i::text,32,'0')::uuid,'accountant','active'
  from institute_subscriptions cross join (values (4),(7)) operators(i) where plan_code='growth';
select pg_temp.reject($q$insert into institute_memberships select institute_id,lpad('6',32,'0')::uuid,'accountant','active'
  from institute_subscriptions where plan_code='growth'$q$, '23514','fourth Growth accountant');
update institute_memberships set status='suspended' where role='accountant' and status='active';
update institute_subscriptions set plan_code='starter' where plan_code='growth';

-- Exercise changes with the same real roles and request subjects.
select pg_temp.reject($q$update institute_subscriptions set billing_interval='yearly' where plan_code='free'$q$,
  '23514','free billing mismatch');
select pg_temp.reject($q$update institute_subscriptions set billing_interval='free' where plan_code='starter'$q$,
  '23514','paid billing mismatch');
select pg_temp.reject($q$update institute_subscriptions set expires_at=null where plan_code='starter'$q$,
  '23514','paid term requires expiry');
select pg_temp.reject($q$update institute_subscriptions set expires_at=starts_at where plan_code='starter'$q$,
  '23514','expiry must follow start');
update institute_subscriptions set starts_at=now()-interval '2 months', expires_at=now()-interval '1 month'
  where plan_code='starter';
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*)=1 from students),'expired plan retains reads');
select pg_temp.reject($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-exp-adm-0001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Expired','Guardian','9000000000')$q$,
  '42501','expired admission');
select pg_temp.reject($q$select public.update_student_profile(institute_id,'expired-edit',id,version,name,guardian_name,mobile,admitted_on) from students$q$,
  '42501','expired plan rejects profile RPC');
select pg_temp.reject($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-b-s1-0000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Student B','Guardian','9000000000',current_date,'S1')$q$,
  '42501','expired plan rejects even matching replay');
select pg_temp.reject($q$update students set name='Expired'$q$,'42501','expired plan prevents edits');
select pg_temp.reject($q$update institute_subscriptions set expires_at=now()+interval '1 year'$q$,
  '42501','admin cannot renew');
reset role;
reset request.jwt.claim.sub;
set role service_role;
update institute_subscriptions set billing_interval='yearly', starts_at=now(), expires_at=now()+interval '1 year'
  where plan_code='starter';
update institute_memberships set status='active' where user_id=lpad('3',32,'0')::uuid;
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
select pg_temp.expect(exists(select from audit_logs where entity='institute_subscriptions'
  and previous_state::jsonb->>'billing_interval'='monthly' and new_state::jsonb->>'billing_interval'='yearly'
  and (new_state::jsonb->>'expires_at')::timestamptz=now()+interval '1 year'),'trusted renewal history');
select (public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-first-b-0001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','First B','Guardian','9000000000')->'student'->>'id')::uuid as first_b_id \gset
select public.deactivate_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-first-b-de01',:'first_b_id',current_date,'paused','Keep inactive',p_expected_version=>1);
select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-imp-0002-001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Imported','Guardian','9000000000',current_date,'stu-0002');
select id as imp_id from students where student_id='stu-0002' \gset
select public.deactivate_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-imp-de-00001',:'imp_id',current_date,'paused','Legacy inactive',p_expected_version=>1);
reset role;
reset request.jwt.claim.sub;
insert into students(institute_id,name,guardian_name,mobile,batch_id,active)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','First A','Guardian','9000000000','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',false);
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select student_id='STU-0001' from students where name='First A'),'A automatic ID');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.expect((select student_id='STU-0001' and not active from students where name='First B'),
  'independent B numbering');
select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-acct-adm-001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Accountant admission','Guardian','9000000000');
select pg_temp.expect((select student_id='STU-0003' from students where name='Accountant admission'),
  'accountant admission skips inactive and imported codes');
\ir settings.sql
select pg_temp.reject($q$update students set name='Edit'$q$,'42501','accountant edit denied');
select pg_temp.reject($q$select public.admit_student('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','acc-acct-cross-1','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Foreign','Guardian','9000000000')$q$,
  '42501','accountant cannot admit across institutes');
select pg_temp.reject($q$update institute_subscriptions set status='active'$q$,'42501','accountant cannot activate');
select pg_temp.reject($q$insert into batches(institute_id,session_id,name) select id,id,'Bad' from academic_sessions$q$,
  '42501','accountant cannot add batch');
select pg_temp.reject($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   'bulk-rollback-'||i,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bulk '||i,'Guardian','9000000000')
   from generate_series(1,249) i$q$, '23514','accountant cannot exceed Starter limit');
select pg_temp.expect((select count(*)=2 from students where active),'bulk quota failure rolls back all admissions');
reset role;
reset request.jwt.claim.sub;
set role service_role;
update institute_memberships set status='suspended' where user_id=lpad('3',32,'0')::uuid;
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.reject($q$select public.admit_student('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','acc-susp-adm-001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Suspended','Guardian','9000000000')$q$,
  '42501','suspended accountant cannot admit');
reset role;
reset request.jwt.claim.sub;
set role service_role;
update institute_subscriptions set status='suspended' where plan_code='starter';
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
select pg_temp.expect(exists(select from students),'suspended term preserves reads');
select pg_temp.reject($q$select public.create_session('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Term','dated',current_date,current_date)$q$,
  '42501','suspended term blocks session writes');
reset role;
reset request.jwt.claim.sub;
-- Restore Starter subscription active so classes.sql & students.sql run on an active term.
set role service_role;
update institute_subscriptions set status='active' where plan_code='starter';
reset role;
select pg_temp.expect(exists(select from pg_constraint where conrelid='public.students'::regclass
  and contype='u' and pg_get_constraintdef(oid)='UNIQUE (institute_id, id)'), 'tenant student reference key');
\ir onboarding.sql
