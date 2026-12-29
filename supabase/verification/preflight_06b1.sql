-- Phase 06B.1 read-only preflight before applying 20261229000700_fee_generation_foundation.sql.
-- Run as a trusted read-only operator. Makes zero modifications.

-- 1. Confirm prerequisite tables from 000100..000600 exist.
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'institutes', 'institute_subscriptions', 'academic_sessions',
    'classes', 'batches', 'students', 'student_enrollment_events'
  )
order by table_name;

-- 2. Detect any negative fee defaults on classes or batches (must be 0 rows).
select 'classes' as source_table, institute_id, id, monthly_fee_paise
from public.classes
where monthly_fee_paise is not null and monthly_fee_paise < 0
union all
select 'batches' as source_table, institute_id, id, monthly_fee_paise
from public.batches
where monthly_fee_paise is not null and monthly_fee_paise < 0;

-- 3. Inventory active students with NULL tuition defaults on both batch and class
--    (these will cleanly report missing_fee_configuration until rules/defaults are added).
select s.institute_id, count(*) as active_students_without_tuition_default
from public.students s
join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
join public.classes c on c.institute_id = b.institute_id and c.id = b.class_id
where s.active
  and b.monthly_fee_paise is null
  and c.monthly_fee_paise is null
group by s.institute_id;

-- 4. Inventory Starter/Free/Growth active subscriptions (confirm approved limits 49 / 250 / 750).
select code, student_limit, admin_limit, accountant_limit, monthly_paise, yearly_paise
from public.subscription_plans
order by student_limit;

-- 5. Confirm no active student exceeds plan limits.
select t.institute_id, t.plan_code, p.student_limit,
       count(s.id) filter (where s.active) as active_students
from public.institute_subscriptions t
join public.subscription_plans p on p.code = t.plan_code
left join public.students s on s.institute_id = t.institute_id
group by t.institute_id, t.plan_code, p.student_limit
having count(s.id) filter (where s.active) > p.student_limit;
