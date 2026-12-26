\ir assertions.sql
-- Check resulting ACLs, not only whether policies happen to hide rows.
select pg_temp.expect((select bool_and(c.relrowsecurity and
  not has_any_column_privilege(r, c.oid, 'INSERT, UPDATE, REFERENCES') and
  not has_table_privilege(r, c.oid, 'DELETE, TRUNCATE, TRIGGER') and
  has_table_privilege(r,c.oid,'SELECT') = (r='authenticated'))
  from pg_class c cross join unnest(array['anon','authenticated','service_role']) r
  where c.oid in ('public.academic_sessions'::regclass,'public.classes'::regclass,'public.batches'::regclass)),
  'hierarchy RLS and effective grants');
select pg_temp.expect(count(*)=9 and bool_and(
  p.prosecdef and pg_get_userbyid(p.proowner)=current_user and
  coalesce('search_path=""'=any(p.proconfig),false) and
  has_function_privilege('authenticated',p.oid,'execute') and
  not has_function_privilege('anon',p.oid,'execute') and
  not has_function_privilege('service_role',p.oid,'execute')),
  'nine management RPCs owned by migration role with pinned search path and restricted execution')
from pg_proc p where p.pronamespace='public'::regnamespace
  and proname ~ '^(create|update|set)_(session|class|batch)(_status)?$';
select pg_temp.expect(bool_and(not has_function_privilege(r,p.oid,'execute')),
 'no app role can invoke private lock, audit or guard functions')
from pg_proc p cross join unnest(array['anon','authenticated','service_role']) r
where p.pronamespace='fee_private'::regnamespace
 and proname in ('guard_student_enrollment','enforce_batch_capacity','record_change','lock_tenant_write');

\set b bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.expect(not exists(select from classes) and not exists(select from batches),
  'suspended member loses hierarchy reads');
select pg_temp.reject(format('select public.create_session(%L,''Denied'',''ongoing'')', :'b'),
 '42501','suspended member cannot create sessions');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
select pg_temp.reject(format($q$select public.create_session(%L,E'\tSpring\n','ongoing')$q$,:'b'),
 '23505','normalization trims tabs and newlines');
select pg_temp.reject(format($q$select public.create_session(%L,E'\t \n','ongoing')$q$,:'b'),
 '23514','whitespace-only labels rejected');
select pg_temp.reject(format($q$select public.create_session(%L,'No expiry','dated',current_date,'infinity')$q$,:'b'),
 '23514','dated sessions require finite endpoints');
select pg_temp.reject(format($q$select public.update_session(%L,%L,'Spring','dated',current_date-10,current_date-2)$q$,:'b',:'b'),
 '23514','cannot close dates around active students');
select pg_temp.reject(format($q$select public.update_batch(%L,%L,'Rename')$q$,:'b',:'b'),
 '42883','incomplete edit cannot silently clear capacity or schedule');
select pg_temp.reject(format($q$select public.update_class(%L,%L,'Rename')$q$,:'b',:'b'),
 '42883','incomplete edit cannot silently clear fees');
select pg_temp.reject(format($q$select public.create_batch(%L,%L,%L,'Bad array',false,array[['Mon','Tue']])$q$,:'b',:'b',:'b'),
 '23514','reject multidimensional weekdays');
select pg_temp.reject($q$update students set admitted_on=current_date+2$q$,'23514','cannot future date students');
select pg_temp.reject($q$update students set student_id='changed'$q$,'42501','student codes immutable');
select pg_temp.reject($q$update students set id=gen_random_uuid()$q$,'42501','student UUID immutable');

-- Roll back all extra fixture writes so the numbered races retain their starting state.
savepoint lifecycle;
select (create_session(:'b','Closed dates','dated',current_date-10,current_date-2)).id as closed_id \gset
select (create_class(:'b',:'closed_id','Old class')).id as old_class \gset
select pg_temp.reject(format($q$insert into students(institute_id,name,guardian_name,mobile,batch_id)
 select institute_id,'Late','Guardian','9876543210',id from batches where class_id=%L$q$,:'old_class'),
 '23514','no admission after end date');
select (create_batch(:'b',:'b',:'b','One seat',false,null,null,null,1)).id as seat \gset
insert into students(institute_id,name,guardian_name,mobile,batch_id,active)
values (:'b','Seated','Guardian','9876543210',:'seat',true),(:'b','Inactive','Guardian','9876543211',:'seat',false);
select pg_temp.reject($q$update students set active=true where name='Inactive'$q$,'23514','reactivation into full batch denied');
select pg_temp.reject(format($q$update students set batch_id=%L where student_id='S1'$q$,:'seat'),
 '23514','active direct move into full batch denied');
update students set active=false where name='Seated';
select set_batch_status(:'b',:'seat','archived');
select pg_temp.reject($q$update students set active=true where name='Inactive'$q$,'23514','reactivation into archived batch denied');
select pg_temp.expect((select count(*)=2 and bool_and(not active) from students where batch_id=:'seat'),
 'failed reactivations preserve inactive history');
select set_batch_status(:'b',:'seat','active');
update students set active=true where name='Inactive';
select pg_temp.expect((select active from students where name='Inactive'),'reactivation after restore succeeds');
select pg_temp.expect(exists(select from audit_logs where entity='batches' and record_id=:'seat'
  and actor_id=auth.uid() and new_state::jsonb->>'class_id'=:'b')
  and not exists(select from audit_logs where concat(previous_state,new_state) ~ 'Seated|Guardian|9876543210|One seat'),
  'tenant audit binds actor and hierarchy without personal fields');
rollback to lifecycle;
insert into students(institute_id,name,guardian_name,mobile,batch_id)
 values (:'b','Retry','Guardian','9876543210',:'b');
select pg_temp.expect((select student_id='STU-0004' from students where name='Retry'),
 'rollback and retry preserve automatic numbering');
rollback to lifecycle;
reset role;
reset request.jwt.claim.sub;
