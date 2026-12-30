\ir assertions.sql

-- 1. Confirm pre-existing fee charges, students, and approved plan limits remain intact.
select pg_temp.expect(
  (select count(*) > 0 from public.fee_charges)
  and (select student_limit = 49 from public.subscription_plans where code = 'free')
  and (select student_limit = 250 from public.subscription_plans where code = 'starter')
  and (select student_limit = 750 from public.subscription_plans where code = 'growth'),
  'legacy fee charges and approved plan limits preserved across 06B.2 upgrade'
);

-- 2. Direct authenticated writes revoked on all Phase 06B.2 tables.
select pg_temp.expect(
  not has_any_column_privilege('authenticated', 'public.payments'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.payments'::regclass, 'DELETE')
  and not has_any_column_privilege('authenticated', 'public.receipt_snapshots'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.receipt_snapshots'::regclass, 'DELETE')
  and not has_any_column_privilege('authenticated', 'public.student_credit_ledger'::regclass, 'INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.student_credit_ledger'::regclass, 'DELETE'),
  'direct writes revoked on Phase 06B.2 payment tables'
);

-- 3. Post-upgrade preview & reconciliation execute cleanly on upgraded legacy charges.
do $$
declare
  v_inst uuid;
  v_stu uuid;
  v_prev jsonb;
  v_recon jsonb;
begin
  select c.institute_id, c.student_id into v_inst, v_stu
  from public.fee_charges c
  where c.original_paise > 0
  order by c.id
  limit 1;
  perform pg_temp.expect(v_inst is not null and v_stu is not null, 'upgraded legacy fee charge exists');

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000002', true);

  v_prev := public.preview_payment_collection(v_inst, v_stu, '[{"method":"Cash","amount_paise":10000}]'::jsonb, 'oldest_first', null, false, true);
  v_recon := public.get_financial_reconciliation(v_inst);
  perform pg_temp.expect(
    (v_prev->>'preview_hash') is not null
    and (v_recon->>'is_balanced')::boolean = true
    and (select count(*) = 0 from public.payments),
    'upgraded legacy accountant preview & reconciliation succeed without mutating rows'
  );
  reset role;
end $$;
