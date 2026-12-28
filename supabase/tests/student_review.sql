-- Sourced inside students.sql's life_b savepoint, after the full five-event cycle.
select pg_temp.expect(
  (select count(*)=1 and bool_and(active_count=0 and inactive_count=0 and batch_capacity=5)
     from student_counts(:'b',:'tr_batch'))
  and (select active_count=(select count(*) from students where active) and student_limit=250
         from student_counts(:'b'))
  and not exists(select from student_counts(:'a'))
  and not exists(select from student_counts(:'b',:'a')), 'counts scoped to institute and batch');
select pg_temp.expect(
  (select count(*)=1 from search_students(:'b',p_query=>'+91 98765 43210',p_limit=>1))
  and not exists(select from search_students(:'b',p_query=>'%'))
  and not exists(select from search_students(:'b',p_query=>'_',p_batch_id=>:'b'))
  and not exists(select from search_students(:'b',p_active=>false,p_query=>'HFA-9001'))
  and not exists(select from search_students(:'b',p_class_id=>:'a'))
  and not exists(select from search_students(:'b',p_batch_id=>:'tr_batch')),
  'phone country code, literal wildcards and scoped filters');
with first_page as (select id from search_students(:'b',p_limit=>2)),
rest as (select id from search_students(:'b',p_after_id=>(select id from first_page order by id desc limit 1)))
select pg_temp.expect(
  (select count(*) from first_page)=2 and not exists(select * from first_page intersect select * from rest)
  and (select count(*) from rest)+2=(select count(*) from students), 'stable UUID pagination');

select pg_temp.reject(format($q$select update_student_profile(%L,'null-version',%L,null,'Aarav','Parent','9876543210',current_date-10)$q$,:'b',:'aarav_id'),'40001','profile requires version');
select pg_temp.reject(format($q$select deactivate_student(%L,'no-version-deact',%L,current_date,'reason')$q$,:'b',:'aarav_id'),'40001','deactivate requires version');
select pg_temp.reject(format($q$select reactivate_student(%L,'no-version-react',%L,%L,current_date)$q$,:'b',:'aarav_id',:'b'),'40001','reactivate requires version');
select pg_temp.reject(format($q$select transfer_student_batch(%L,'no-version-move',%L,%L,current_date)$q$,:'b',:'aarav_id',:'tr_batch'),'40001','transfer requires version');
select pg_temp.reject(format($q$select transfer_student_batch(%L,'bad-version-move',%L,%L,current_date,null,4)$q$,:'b',:'aarav_id',:'tr_batch'),'40001','stale transfer rejected');
select pg_temp.reject(format($q$select reactivate_student(%L,'bad-version-react',%L,%L,current_date,null,4)$q$,:'b',:'aarav_id',:'b'),'40001','stale reactivation rejected');
select pg_temp.reject(format($q$select deactivate_student(%L,'bad-version-deact',%L,current_date,'test',null,4)$q$,:'b',:'aarav_id'),'40001','stale deactivation rejected');
select pg_temp.reject(format($q$select update_student_profile(%L,'bad-clear-key',%L,5,'Aarav','Parent','9876543210',current_date-10,p_clear_fields=>array['student_id'])$q$,:'b',:'aarav_id'),'22023','clear list cannot change identity');
select pg_temp.reject(format($q$select update_student_profile(%L,'bad-chronology',%L,5,'Aarav','Parent','9876543210',current_date)$q$,:'b',:'aarav_id'),'23514','cannot move admission past transfer');
select pg_temp.reject(format($q$select admit_student(%L,'future-date',%L,'Future','Guardian','9876543210',current_date+1)$q$,:'b',:'b'),'23514','cannot future date students');
select pg_temp.reject(format($q$select admit_student(%L,'invalid-phone',%L,'Phone','Guardian','ABC9876543210')$q$,:'b',:'b'),'22023','reject letters in phone');
select pg_temp.expect(
  transfer_student_batch(:'b','req-tr-ok-000001',:'aarav_id',:'tr_batch',current_date-5,'Preferred evening slot',2)->>'replayed'='true'
  and deactivate_student(:'b','req-deact-ok-0001',:'aarav_id',current_date-2,'relocated','Moved to Gurgaon',3)->>'replayed'='true'
  and reactivate_student(:'b','req-re-ok-000001',:'aarav_id',:'b',current_date,'Returned to Noida',4)->>'replayed'='true'
  and (select count(*)=5 from student_enrollment_events where student_id=:'aarav_id'),
  'exact transition retries are side-effect free');
select pg_temp.reject(format($q$select deactivate_student(%L,'req-re-ok-000001',%L,current_date,'other',null,5)$q$,:'b',:'aarav_id'),'22023','key cannot cross operations');
select pg_temp.expect(
  (update_student_profile(:'b','req-upd-ok-00001',:'aarav_id',1,'Aarav Singh','Rakesh Singh','9876543210',current_date-10,
       p_roll_number=>'R-12',p_clear_fields=>array['previous_school'],p_reason_note=>'Corrected roll number')
    ->'student'->>'version')='5', 'edit retry returns current data without overwriting changes');
select pg_temp.expect(not exists(select from audit_logs where entity='students' and
   concat(previous_state,new_state) ~ 'Aarav|Rakesh|9876543210|Gurgaon|Noida|Sector 62|Trial player'),
   'operational audit excludes personal data and reason notes');

savepoint private_review;
select update_student_profile(:'b','reset-whatsapp',:'aarav_id',5,'Aarav Singh','Rakesh Singh','9876543210',current_date-10,
   p_whatsapp_same=>true,p_clear_fields=>array['date_of_birth','address','admission_number']);
select pg_temp.expect((get_student_profile(:'b',:'aarav_id')->'student') @>
  '{"whatsapp_same":true,"whatsapp_mobile":null,"date_of_birth":null,"address":null,"admission_number":null,"roll_number":"R-12"}',
  'explicit clear removes only selected details and custom WhatsApp');
select admit_student(:'b','actor-bound-key',:'b','Unique Admission','Guardian','9988776655');
select pg_temp.expect((select admitted_on=(statement_timestamp() at time zone 'Asia/Kolkata')::date from students where name='Unique Admission'),'default admission uses Kolkata');
reset role;
select pg_temp.expect(not exists(select from fee_private.idempotency_requests r where
  to_jsonb(r)::text ~ 'Aarav|Rakesh|Noida|Trial player' or event_id is null or actor_id is null)
  and not exists(select from information_schema.columns where table_schema='fee_private' and table_name='idempotency_requests' and column_name='response'),
  'deduplication ledger stores no profile snapshots');
select pg_temp.expect((select prosecdef and pg_get_userbyid(proowner)=current_user and 'search_path=""'=any(proconfig)
 and not has_function_privilege('anon',oid,'execute') and not has_function_privilege('service_role',oid,'execute')
 from pg_proc where oid='fee_private.student_details(uuid,uuid)'::regprocedure),'private projection helper pinned and owned by migration role');
set role anon;
select pg_temp.reject(format('select public.student_counts(%L)',:'b'),'42501','anonymous count denied');
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
select pg_temp.reject(format($q$select admit_student(%L,'actor-bound-key',%L,'Unique Admission','Guardian','9988776655')$q$,:'b',:'b'),'42501','another active member cannot replay');
select pg_temp.reject('select remarks from students','42501','private fields unavailable via direct SELECT');
select pg_temp.expect(not exists(select from student_enrollment_events)
  and not ((get_student_profile(:'b',:'aarav_id')->'student') ?| array['address','date_of_birth','remarks','whatsapp_mobile'])
  and get_student_profile(:'b',:'aarav_id')->'events'='[]'::jsonb
  and fee_private.student_details(:'a',:'aarav_id') is null,
  'accountant sees a limited profile without sensitive history');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select pg_temp.reject(format($q$select update_student_profile(%L,'foreign-edit',%L,6,'Aarav','Parent','9876543210',current_date-10)$q$,:'a',:'aarav_id'),'P0002','foreign UUID hidden within own institute');
select pg_temp.expect(not exists(select from student_enrollment_events where student_id=:'aarav_id'),
  'foreign events remain inaccessible to other admin');
rollback to private_review;
