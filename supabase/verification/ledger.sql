-- Staging SQL Editor. No writes. Compare against the exact approved release.
begin read only;
with expected(version,name) as (values
  ('20261224000100','foundation'),
  ('20261224000200','admissions_and_terms'),
  ('20261224000300','onboarding'),
  ('20261224000400','account_settings'),
  ('20261226000500','classes_batches_foundation'),
  ('20261228000600','student_lifecycle')
)
select version,e.name as expected_name,m.name as recorded_name,
 case when e.name is null then 'STOP unexpected'
      when m.version is null then 'pending'
      when m.name is distinct from e.name then 'STOP name mismatch'
      else 'recorded' end as result
from expected e full join supabase_migrations.schema_migrations m using(version)
order by version;
select current_setting('server_version') as postgres_version,
 to_regclass('public.classes') as classes,
 to_regclass('public.student_enrollment_events') as history,
 to_regclass('fee_private.idempotency_requests') as retries,
 to_regprocedure('public.plan_usage(uuid)') as settings,
 to_regprocedure('public.student_counts(uuid,uuid)') as counts;
select code,student_limit,admin_limit,accountant_limit from public.subscription_plans order by student_limit;
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id='institute-logos';
select policyname,cmd,roles,qual,with_check from pg_policies where schemaname='storage' and tablename='objects';
select c.relname, c.relrowsecurity, has_table_privilege('anon',c.oid,'SELECT') as anonymous_read
from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') order by 1;
select proname,pg_get_userbyid(proowner) as owner,prosecdef,proconfig,
 has_function_privilege('anon',oid,'EXECUTE') as anonymous_execute,
 has_function_privilege('authenticated',oid,'EXECUTE') as user_execute
from pg_proc where pronamespace='public'::regnamespace and proname in
 ('admit_student','update_student_profile','transfer_student_batch','deactivate_student',
 'reactivate_student','search_students','get_student_profile','check_student_duplicates',
 'student_counts','plan_usage','logo_admin_id','record_logo_change','create_class','create_session','create_batch')
order by proname;
select count(*) as institutes from public.institutes;
select count(*) as students,count(*) filter(where active) as active_students from public.students;
select count(*) as counters from fee_private.student_numbers;
commit;
