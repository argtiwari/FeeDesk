-- Phase 06B.2 — Read-only Preflight Verification
-- Run inside an explicit READ ONLY transaction BEFORE applying 20261230000800_payment_ledger.sql.
-- Safe to run on production or staging; performs zero writes.

-- 1. Confirm prerequisite tables and constraints from 000100–000700 exist.
select
  to_regclass('public.institutes') is not null as has_institutes,
  to_regclass('public.students') is not null as has_students,
  to_regclass('public.classes') is not null as has_classes,
  to_regclass('public.batches') is not null as has_batches,
  to_regclass('public.fee_charges') is not null as has_fee_charges,
  to_regclass('public.institute_billing_settings') is not null as has_billing_settings,
  to_regclass('public.financial_audit_logs') is not null as has_financial_audit_logs,
  to_regclass('fee_private.financial_idempotency_requests') is not null as has_fin_idempotency,
  exists (select 1 from pg_constraint where conname = 'batches_hierarchy_key') as has_batches_hierarchy_key;

-- 2. Inventory existing financial rows before upgrade (must remain byte-identical).
select 'fee_charges' as table_name, count(*) as row_count from public.fee_charges
union all select 'fee_waivers', count(*) from public.fee_waivers
union all select 'late_fee_waivers', count(*) from public.late_fee_waivers
union all select 'student_concessions', count(*) from public.student_concessions
union all select 'fee_generation_runs', count(*) from public.fee_generation_runs
union all select 'students', count(*) from public.students
order by table_name;

-- 3. Check for any fee_charges invariant anomalies that would conflict with payment allocation.
select count(*) as anomalous_charges
from public.fee_charges
where original_paise < 0
   or discount_paise < 0
   or waiver_paise < 0
   or discount_paise + waiver_paise > original_paise
   or paid_principal_paise < 0
   or paid_principal_paise > original_paise - discount_paise - waiver_paise
   or paid_late_paise < 0
   or (assessed_late_paise is null and (paid_late_paise > 0 or late_fee_waived_paise > 0))
   or (assessed_late_paise is not null and paid_late_paise + late_fee_waived_paise > assessed_late_paise);

-- 4. Verify no Phase 06B.2 target objects already exist (drift detection).
select
  to_regclass('public.payments') as payments_table,
  to_regclass('public.payment_splits') as payment_splits_table,
  to_regclass('public.payment_allocations') as payment_allocations_table,
  to_regclass('public.receipt_snapshots') as receipt_snapshots_table,
  to_regclass('public.student_credit_ledger') as credit_ledger_table,
  to_regclass('public.payment_refunds') as refunds_table,
  to_regclass('public.payment_refund_items') as refund_items_table,
  to_regclass('public.payment_correction_requests') as correction_requests_table,
  to_regclass('public.institute_receipt_profiles') as receipt_profiles_table,
  to_regclass('fee_private.receipt_numbers') as receipt_numbers_table,
  to_regclass('fee_private.refund_numbers') as refund_numbers_table;

-- 5. Confirm approved subscription catalog limits remain intact (49 / 250 / 750).
select code, student_limit, admin_limit, accountant_limit
from public.subscription_plans
order by student_limit;
