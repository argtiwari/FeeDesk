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

-- 4. Return aggregate counts only. Use the same normalisation as admission.
with grouped as (
  select count(*) n from public.students
  group by institute_id,fee_private.normalize_label(name),
    case when length(mobile)=12 and mobile like '91%' then substr(mobile,3)
         when length(mobile)=11 and mobile like '0%' then substr(mobile,2)
         else mobile end
  having count(*)>1
)
select count(*) as probable_groups,coalesce(sum(n),0) as affected_students from grouped;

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

select grantee,privilege_type,array_agg(column_name order by column_name) as columns
from information_schema.column_privileges
where table_schema='public' and table_name='students' and grantee in ('anon','authenticated','service_role','PUBLIC')
group by grantee,privilege_type;

-- 7. Review actual ledger order separately from physical schema checks.
do $$
declare applied text[];
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    select array_agg(version order by version) into applied from supabase_migrations.schema_migrations;
    raise notice 'Applied migration versions: %',applied;
    if not coalesce(applied @> array['20261224000400','20261226000500'],false) then
      raise warning 'Stop hosted rollout and reconcile 00400 and 00500 first';
    end if;
  else
    raise notice 'No migration ledger available';
  end if;
end $$;
