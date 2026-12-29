\ir assertions.sql

-- 1. Confirm populated two-institute legacy records remain intact (active + inactive + imported codes).
select pg_temp.expect(
  (select count(*) >= 2 from public.institutes)
  and (select count(*) > 0 from public.students where active)
  and (select count(*) > 0 from public.students where not active)
  and (select count(*) > 0 from public.students where student_id not like 'STU-%')
  and (select count(*) > 0 from public.classes)
  and (select count(*) > 0 from public.batches)
  and (select count(*) > 0 from public.student_enrollment_events where event_type = 'baseline')
  and (select count(*) > 0 from public.student_enrollment_events where event_type = 'admitted'),
  'two-institute legacy students, imported codes, classes, batches and enrollment events preserved'
);

-- 2. Existing fee defaults and approved subscription limits (49 / 250 / 750) preserved.
select pg_temp.expect(
  (select student_limit = 49 from public.subscription_plans where code = 'free')
  and (select student_limit = 250 from public.subscription_plans where code = 'starter')
  and (select student_limit = 750 from public.subscription_plans where code = 'growth')
  and exists (select 1 from public.classes where monthly_fee_paise = 100000)
  and exists (select 1 from public.batches where monthly_fee_paise = 120000)
  and exists (select 1 from public.batches where monthly_fee_paise = 0),
  'legacy fee defaults (positive & explicit zero) and approved plan limits preserved'
);

-- 3. New hierarchy constraint present and no direct authenticated writes on financial tables.
select pg_temp.expect(
  exists (select 1 from pg_constraint where conname = 'batches_hierarchy_key')
  and not has_any_column_privilege('authenticated', 'public.fee_charges'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.fee_charges'::regclass, 'DELETE')
  and not has_any_column_privilege('authenticated', 'public.fee_rules'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.fee_rules'::regclass, 'DELETE')
  and not has_any_column_privilege('authenticated', 'public.fee_waivers'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.fee_waivers'::regclass, 'DELETE'),
  'batches_hierarchy_key added and direct financial writes revoked'
);

-- 4. Preview RPC executes cleanly against upgraded legacy students (active admin of first tenant)
--    without creating unwanted rows in fee_charges.
do $$
declare
  v_inst uuid;
  v_admin uuid;
  v_prev jsonb;
begin
  select m.institute_id, m.user_id into v_inst, v_admin
  from public.institute_memberships m
  join public.institute_subscriptions t on t.institute_id = m.institute_id
  where m.role = 'admin' and m.status = 'active' and t.status = 'active'
    and (t.expires_at is null or t.expires_at > now())
  order by m.institute_id
  limit 1;

  perform pg_temp.expect(v_inst is not null and v_admin is not null, 'active legacy admin available for post-upgrade preview');
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  v_prev := public.preview_monthly_fee_generation(v_inst, '2026-12', 'institute', null, null, 50);
  perform pg_temp.expect(
    (v_prev->'summary'->>'eligible_count')::int > 0
    and (v_prev->'summary'->>'skipped_count')::int > 0
    and (v_prev->>'preview_hash') is not null
    and (select count(*) = 0 from public.fee_charges),
    'post-upgrade fee generation preview runs cleanly without mutating records'
  );

  -- Accountant on upgraded legacy DB may read configuration, denied preview & mutations.
  perform set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000002', true);
  perform pg_temp.expect(
    public.get_fee_configuration(v_inst) is not null,
    'upgraded legacy accountant can read fee configuration'
  );
  begin
    perform public.preview_monthly_fee_generation(v_inst, '2026-12', 'institute', null, null, 50);
    raise exception 'upgraded legacy accountant allowed preview';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;
