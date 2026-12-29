# Sourced only by run.sh in the private test cluster.
# Rehearses upgrading a POPULATED two-institute post-00600 database (`legacy_04b1`)
# to Phase 06B.1 (`20261229000700_fee_generation_foundation.sql`), verifying exact
# data equality (not just row counts), read-only preflight, forced rollback, and
# post-upgrade fee preview compatibility.
sql -c "create database legacy_06b1 template legacy_04b1"
legacy6() { sql -d legacy_06b1 "$@"; }

# Seed realistic legacy fee defaults, active/inactive students, imported codes,
# and a historical enrollment event across BOTH institutes before migration.
legacy6 -1 -c "
  -- Verify two distinct legacy institutes exist.
  do \$\$ begin
    assert (select count(*) >= 2 from public.institutes);
    assert (select count(*) > 0 from public.students where active);
    assert (select count(*) > 0 from public.students where not active);
    assert (select count(*) > 0 from public.student_enrollment_events where event_type = 'baseline');
  end \$\$;

  -- Populate existing fee defaults: positive class default (₹1,000), explicit ₹0 batch,
  -- and NULL default on a second batch/class to verify missing_config distinction.
  with ranked_classes as (
    select institute_id, id, row_number() over (partition by institute_id order by created_at, id) as rn
    from public.classes
  )
  update public.classes c
  set monthly_fee_paise = case when rc.rn = 1 then 100000 else null end
  from ranked_classes rc
  where c.institute_id = rc.institute_id and c.id = rc.id;

  with ranked_batches as (
    select institute_id, id, row_number() over (partition by institute_id order by created_at, id) as rn
    from public.batches
  )
  update public.batches b
  set monthly_fee_paise = case when rb.rn = 1 then 120000 when rb.rn = 2 then 0 else null end
  from ranked_batches rb
  where b.institute_id = rb.institute_id and b.id = rb.id;

  -- Ensure at least one legacy student carries an imported code and historical admission event.
  with target_student as (
    select institute_id, id, batch_id, admitted_on
    from public.students
    where active
    order by institute_id, id
    limit 1
  )
  insert into public.student_enrollment_events (
    institute_id, student_id, event_type, from_batch_id, to_batch_id, effective_date, reason_code, actor_id
  )
  select institute_id, id, 'admitted', null, batch_id, admitted_on, 'legacy_import', null
  from target_student;

  -- Ensure legacy imported student code exists inside the populated fixture.
  do \$\$ begin
    if not exists (select 1 from public.students where student_id not like 'STU-%') then
      insert into public.students (institute_id, student_id, name, guardian_name, mobile, batch_id, admitted_on, active)
      select s.institute_id, 'IMP-LEGACY-01', 'Legacy Imported Pupil', 'Parent Legacy', '9811002233', s.batch_id, date '2026-01-05', true
      from public.students s where s.active limit 1;
    end if;
  end \$\$;

  -- Provision one active Admin and one active Accountant on Legacy Tuition (Starter)
  -- so post-upgrade role checks run against real upgraded memberships.
  insert into auth.users (id, email) values
    ('e0000000-0000-0000-0000-000000000001', 'legacy-admin@example.com'),
    ('e0000000-0000-0000-0000-000000000002', 'legacy-acct@example.com')
  on conflict (id) do nothing;
  insert into public.profiles (id, display_name) values
    ('e0000000-0000-0000-0000-000000000001', 'Legacy Admin'),
    ('e0000000-0000-0000-0000-000000000002', 'Legacy Accountant')
  on conflict (id) do nothing;
  insert into public.institute_memberships (institute_id, user_id, role, status)
  select i.id, u.uid, u.role, 'active'
  from public.institutes i
  cross join (values
    ('e0000000-0000-0000-0000-000000000001'::uuid, 'admin'),
    ('e0000000-0000-0000-0000-000000000002'::uuid, 'accountant')
  ) u(uid, role)
  where i.name = 'Legacy Tuition'
  on conflict (institute_id, user_id) do nothing;
"

# Complete JSONB data fingerprints across every legacy table (exact values, not row counts).
fp6="
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.students t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.classes t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.batches t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.academic_sessions t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.student_enrollment_events t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id), '[]'::jsonb) from public.institute_subscriptions t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.code), '[]'::jsonb) from public.subscription_plans t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.user_id), '[]'::jsonb) from public.institute_memberships t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id), '[]'::jsonb) from fee_private.student_numbers t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.audit_logs t;
"
before6=$(legacy6 -c "$fp6")

# 1. Read-only preflight must succeed inside an explicit READ ONLY transaction.
legacy6 -1 -c 'set transaction read only' -f verification/preflight_06b1.sql >"$dir/preflight_06b1"
grep -q 'student_enrollment_events' "$dir/preflight_06b1"
grep -q 'starter|250' "$dir/preflight_06b1"
echo "PASS read-only preflight_06b1.sql on populated legacy DB"

# 2. Forced transactional failure near the end of 000700 (after ALTER batches, tables, triggers, RLS).
legacy6 -c "create function public.get_student_fee_charges(uuid, uuid, date) returns int language sql as 'select 1'"
if legacy6 -1 -f "$migration_06b1" 2>"$dir/rejected_06b1"; then
  echo "Expected 06B.1 migration failure rollback test"
  exit 1
fi
grep -Fqi 'get_student_fee_charges' "$dir/rejected_06b1" || { cat "$dir/rejected_06b1"; exit 1; }
[[ $(legacy6 -c "$fp6") == "$before6" ]]
[[ $(legacy6 -c "select to_regclass('public.fee_charges') is null and to_regclass('public.fee_categories') is null and to_regclass('fee_private.financial_idempotency_requests') is null") == t ]]
[[ $(legacy6 -c "select not exists (select 1 from pg_constraint where conname = 'batches_hierarchy_key')") == t ]]
legacy6 -c "drop function public.get_student_fee_charges(uuid, uuid, date)"
echo "PASS populated upgrade rollback: 20261229000700_fee_generation_foundation.sql"

# 3. Clean upgrade preserves exact byte-for-byte JSONB snapshots of every legacy table.
legacy6 -1 -f "$migration_06b1"
[[ $(legacy6 -c "$fp6") == "$before6" ]]
legacy6 -1 -f tests/upgrade_06b1.sql
echo "PASS populated legacy upgrade data equality & post-upgrade checks"
