-- Loaded into a dedicated copy of the prior schema, before 00500.
create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key, name text);
insert into supabase_migrations.schema_migrations values
 ('20261224000100','foundation'),('20261224000200','admissions_and_terms'),('20261224000300','onboarding');

insert into institutes(name) values ('Legacy Academy'), ('Legacy Tuition');
insert into institute_subscriptions(institute_id,plan_code,billing_interval,expires_at)
select id,'free','free',null from institutes where name='Legacy Academy'
union all select id,'starter','monthly',now()+interval '1 month' from institutes where name='Legacy Tuition';
-- Deliberately reuse session and batch UUIDs across tenants.
insert into academic_sessions
select id,lpad(i::text,32,'0')::uuid,'Term '||i,current_date-365*i,current_date+30
from institutes cross join generate_series(1,3) i;
insert into batches
select institute_id,lpad(i::text,32,'0')::uuid,id,
  case when i=2 then 'Evening' else 'Morning' end
from academic_sessions cross join generate_series(1,3) i
where (name='Term 1' and i<=2) or (name='Term 2' and i=3);
insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id,admitted_on,active)
select institute_id,case name when 'Evening' then 'stu-0002' else null end,
       'Legacy Learner','Guardian','9876543210',current_batch,current_date-10,name='Morning'
from (select *,id as current_batch from batches where session_id=lpad('1',32,'0')::uuid) b;
insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id,admitted_on,active)
select institute_id,'OLD/42','Previous Learner','Guardian','9876543211',id,current_date-400,false
from batches where session_id=lpad('2',32,'0')::uuid;

create schema snapshot;
create table snapshot.students as table students;
create table snapshot.sessions as table academic_sessions;
create table snapshot.batches as table batches;
create table snapshot.terms as table institute_subscriptions;
create table snapshot.numbers as table fee_private.student_numbers;
create table snapshot.audit as table audit_logs;
