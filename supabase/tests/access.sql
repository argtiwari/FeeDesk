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
insert into institute_subscriptions (institute_id,plan_code)
  select id, case when name='Fictional A' then 'free' else 'starter' end from institutes;
insert into institute_memberships
  select id, lpad(i::text,32,'0')::uuid, case when i=3 then 'accountant' else 'admin' end, 'active'
  from institutes cross join generate_series(1,3) i where (i=1) = (name='Fictional A');
select pg_temp.reject($q$update institute_subscriptions set plan_code='free' where plan_code='starter'$q$,
  '23514','downgrade cannot strand an accountant');
select pg_temp.reject($q$insert into institute_memberships select institute_id,lpad('4',32,'0')::uuid,'admin','active'
  from institute_subscriptions where plan_code='free'$q$, '23514','second admin');
insert into institute_memberships select institute_id,lpad('4',32,'0')::uuid,'accountant','pending'
  from institute_subscriptions where plan_code='free';
select pg_temp.reject($q$update institute_memberships set status='active' where status='pending'$q$,
  '23514','Free accountant activation');
select pg_temp.reject('select * from students','42501','service role lacks default student access');
reset role;

insert into academic_sessions select id,id,'Spring','2026-01-01','2026-06-30' from institutes;
insert into batches select id,id,id,'Morning' from institutes;
set role anon;
select pg_temp.reject('select * from students','42501','anonymous read');
select pg_temp.reject('insert into students default values','42501','anonymous write');
select pg_temp.reject('select * from subscription_plans','42501','anonymous catalog');
reset role;

set role authenticated;
select pg_temp.expect((select count(*)=0 from institutes),'missing JWT');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'S1','Student B','Guardian','0000000000',id from batches;
select pg_temp.expect((select count(*)=1 from students),'B admission');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select count(*)=0 from students) and (select count(*)=1 from batches)
  and (select count(*)=1 from institutes) and (select count(*)=1 from profiles),'A cannot read B');
with changed as (update students set active=false returning id)
  select pg_temp.expect(count(*)=0,'A cannot update B') from changed;
select pg_temp.reject($q$insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'S2','Other','Guardian','0000000000',id from (values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid)) b(id)$q$,
  '42501','A cannot insert into B');
select pg_temp.reject($q$insert into batches(institute_id,session_id,name)
  select id,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bad' from institutes$q$,'23503','foreign session');
select pg_temp.reject($q$insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'X','Bad','Guardian','0000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' from institutes$q$,
  '23503','foreign batch');
insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id,active)
  select id,'S'||i,'A '||i,'Guardian','0000000000',id,i<=49 from batches cross join generate_series(1,50) i;
select pg_temp.expect((select count(*)=50 and count(*) filter(where active)=49 from students),'inactive history excluded');
select pg_temp.reject($q$insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'s1','Duplicate','Guardian','0000000000',id from batches$q$,'23505','duplicate student code');
select pg_temp.reject($q$insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
  select id,'EXTRA','Extra','Guardian','0000000000',id from batches$q$,'23514','50th active admission');
select pg_temp.reject($q$update students set active=true where student_id='S50'$q$,'23514','reactivation at limit');
update students set active=false where student_id='S49';
update students set active=true where student_id='S50';
select pg_temp.expect((select active from students where student_id='S50'),'reactivation after deactivation');
update students set active=false where student_id='S50';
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
with changed as (update students set active=false returning id)
  select pg_temp.expect(count(*)=0,'accountant cannot edit') from changed;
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
