-- Read-only preflight check for Phase 04B.1 (20261228000600_student_lifecycle.sql).
-- Safe to run inside a READ ONLY transaction. Makes ZERO modifications.

-- 1. Non-finite admission dates (must be 0 rows before migration)
select 'non_finite_admitted_on' as check_name, count(*) as issue_count
from public.students
where not isfinite(admitted_on);

-- 2. Case-insensitive student_id collisions (must be 0 rows)
select 'student_id_collisions' as check_name, count(*) as issue_count
from (
  select institute_id, lower(student_id)
  from public.students
  group by institute_id, lower(student_id)
  having count(*) > 1
) c;

-- 3. Invalid primary mobile format (informational; existing CHECK already guards new rows)
select 'invalid_mobile_format' as check_name, count(*) as issue_count
from public.students
where mobile !~ '^[0-9]{10,15}$';

-- 4. Probable duplicate groups (same normalized name + digits-only mobile within institute)
select institute_id,
       lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) as normalized_name,
       regexp_replace(mobile, '\D', '', 'g') as normalized_mobile,
       count(*) as rows_in_group,
       bool_or(active) as has_active,
       bool_or(not active) as has_inactive
from public.students
group by 1, 2, 3
having count(*) > 1;

-- 5. Legacy roster summary for baseline enrollment event backfill (effective_date stays NULL)
select institute_id,
       count(*) as total_students,
       count(*) filter (where active) as active_students,
       count(*) filter (where not active) as inactive_students
from public.students
group by institute_id
order by institute_id;

-- 6. Current grants on public.students before Phase 04B.1 revokes direct authenticated writes
select grantee, privilege_type, is_grantable
from information_schema.table_privileges
where table_schema = 'public' and table_name = 'students'
order by grantee, privilege_type;

-- 7. Check whether PR #10 migration (20261224000400) exists in schema_migrations if present
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    raise notice 'Check supabase_migrations.schema_migrations for 20261224000400 before hosted rollout.';
  else
    raise notice 'supabase_migrations.schema_migrations table not present in this environment.';
  end if;
end $$;
