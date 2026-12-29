-- Phase 05B.1 — Read-only preflight compatibility checks (PostgreSQL 17)
-- Execute as a trusted read-only reviewer BEFORE applying
-- 20261226000500_classes_batches_foundation.sql to any populated database.
-- Contains SELECT statements only. Never modifies data or schema.

-- 1. Confirm applied migration ledger (verify PR #10's 20261224000400 status)
select version, name
from supabase_migrations.schema_migrations
order by version;

-- 2. Legacy academic_sessions name lengths outside [2, 80] (trimmed)
select institute_id, id, name, length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) as trimmed_len
from public.academic_sessions
where length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) < 2 or length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) > 80
order by institute_id, id;

-- 3. Legacy batches name lengths outside [2, 60] (trimmed)
select institute_id, session_id, id, name, length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) as trimmed_len
from public.batches
where length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) < 2 or length(lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) > 60
order by institute_id, session_id, id;

-- Dated sessions require actual calendar dates.
select institute_id, id from public.academic_sessions
where not isfinite(starts_on) or not isfinite(ends_on);

-- 4. Duplicate normalized session names per institute (must be 0 rows before unique index)
select institute_id,
       lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) as normalized_name,
       array_agg(id order by id) as session_ids,
       array_agg(name order by id) as raw_names,
       count(*) as dup_count
from public.academic_sessions
group by institute_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))
having count(*) > 1;

-- 5. Duplicate normalized batch names per (institute_id, session_id)
-- (Must be 0 rows when backfilling one General class per session.)
select institute_id,
       session_id,
       lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) as normalized_name,
       array_agg(id order by id) as batch_ids,
       array_agg(name order by id) as raw_names,
       count(*) as dup_count
from public.batches
group by institute_id, session_id, lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))
having count(*) > 1;

-- 6. Existing sessions & batches summary with student counts (for backfill review)
select s.institute_id,
       s.id as session_id,
       s.name as session_name,
       s.starts_on,
       s.ends_on,
       count(distinct b.id) as batch_count,
       count(st.id) filter (where st.active) as active_students,
       count(st.id) filter (where not st.active) as inactive_students,
       (statement_timestamp() at time zone 'Asia/Kolkata')::date between s.starts_on and s.ends_on as open_today
from public.academic_sessions s
left join public.batches b
  on b.institute_id = s.institute_id and b.session_id = s.id
left join public.students st
  on st.institute_id = b.institute_id and st.batch_id = b.id
group by s.institute_id, s.id, s.name, s.starts_on, s.ends_on
order by s.institute_id, s.starts_on nulls last, s.id;

-- 7. Invalid / non-Indian student mobiles (informational; mobile regex unchanged in 05B.1)
select institute_id, count(*) as non_indian_mobiles
from public.students
where mobile !~ '^[6-9][0-9]{9}$'
group by institute_id;

-- 8. Case-insensitive student_id collisions (CORRECTED from 05B.0 query #8)
select institute_id,
       array_agg(id order by id) as student_uuids,
       count(*) as collision_count
from public.students
group by institute_id, lower(student_id)
having count(*) > 1;

-- 9. Student ID format inventory & blank/future admission date check
select institute_id,
       count(*) filter (where student_id ~ '^STU-[0-9]{4,}$') as stu_codes,
       count(*) filter (where student_id !~ '^STU-[0-9]{4,}$') as imported_codes,
       count(*) filter (where btrim(student_id) = '') as blank_codes,
       count(*) filter (where admitted_on > (now() at time zone 'Asia/Kolkata')::date) as future_admissions
from public.students
group by institute_id;

-- 10. Current plan usage & over-limit check (includes 200-250 Starter visibility for future task)
select i.id as institute_id,
       sub.plan_code,
       p.student_limit,
       sub.status as term_status,
       count(st.id) filter (where st.active) as active_students,
       count(st.id) filter (where not st.active) as inactive_students
from public.institutes i
join public.institute_subscriptions sub on sub.institute_id = i.id
join public.subscription_plans p on p.code = sub.plan_code
left join public.students st on st.institute_id = i.id
group by i.id, sub.plan_code, p.student_limit, sub.status
order by active_students desc;

-- 11. Preexisting table & column grants and RLS policies on affected objects
select table_name, grantee, privilege_type, column_name
from information_schema.column_privileges
where table_schema = 'public'
  and table_name in ('academic_sessions','batches','students','audit_logs','institute_subscriptions')
  and grantee in ('anon','authenticated','service_role','PUBLIC')
order by table_name, grantee, privilege_type, column_name;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('academic_sessions','batches','students','audit_logs','institute_subscriptions')
order by tablename, policyname;
