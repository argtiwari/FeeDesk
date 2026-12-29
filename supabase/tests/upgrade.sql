\ir assertions.sql
select pg_temp.expect((select count(*)=6 and count(*) filter(where active)=2 from students)
  and not exists(table snapshot.students except table students), 'upgrade preserves all student values and identities');
select pg_temp.expect((select count(*)=6 from academic_sessions)
  and not exists(table snapshot.sessions except select institute_id,id,name,starts_on,ends_on from academic_sessions),
  'upgrade preserves dated sessions including empty sessions');
select pg_temp.expect((select count(*)=6 from batches)
  and not exists(table snapshot.batches except select institute_id,id,session_id,name from batches),
  'upgrade preserves original batch keys and names');
select pg_temp.expect((select count(*)=4 and bool_and(name='General') from classes)
  and (select count(*)=6 and bool_and(b.is_default = (s.name='Term 2'))
       from batches b join classes c on (c.institute_id,c.session_id,c.id)=(b.institute_id,b.session_id,b.class_id)
       join academic_sessions s on (s.institute_id,s.id)=(c.institute_id,c.session_id)),
  'one class per populated tenant/session, default only for single batch');
select pg_temp.expect(not exists(table snapshot.terms except table institute_subscriptions)
  and not exists(table institute_subscriptions except table snapshot.terms)
  and not exists(table snapshot.numbers except table fee_private.student_numbers)
  and not exists(table snapshot.audit except table audit_logs), 'subscriptions, counters and prior audits preserved');
insert into students(institute_id,name,guardian_name,mobile,batch_id)
select institute_id,'Next Learner','Guardian','9876543210',id from batches where is_default;
select pg_temp.expect((select count(*)=2 from students where student_id='STU-0003'),
  'both counters resume and skip inactive imported codes');
