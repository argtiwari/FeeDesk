-- Phase 06B.3 — Read-only Preflight Verification
-- Run inside an explicit READ ONLY transaction BEFORE applying 20261231000900_financial_reports.sql.
-- Safe to run on staging or production; performs zero writes.

select
  to_regclass('public.fee_charges') is not null as has_fee_charges,
  to_regclass('public.fee_waivers') is not null as has_fee_waivers,
  to_regclass('public.late_fee_waivers') is not null as has_late_fee_waivers,
  to_regclass('public.payments') is not null as has_payments,
  to_regclass('public.payment_splits') is not null as has_payment_splits,
  to_regclass('public.payment_allocations') is not null as has_payment_allocations,
  to_regclass('public.student_credit_ledger') is not null as has_credit_ledger,
  to_regclass('public.payment_refunds') is not null as has_payment_refunds,
  to_regclass('public.payment_correction_requests') is not null as has_correction_requests,
  to_regclass('public.receipt_snapshots') is not null as has_receipt_snapshots;

-- Confirm approved subscription limits remain intact (49 / 250 / 750).
select code, student_limit, admin_limit, accountant_limit
from public.subscription_plans
order by student_limit;

-- Check that Phase 06B.3 functions do not already exist (drift detection).
select proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'get_financial_dashboard',
    'get_pending_fees_directory',
    'get_student_statement_report',
    'get_collection_report',
    'get_outstanding_overdue_report',
    'get_concessions_report',
    'get_refunds_reversals_report',
    'get_advance_credit_report',
    'get_pending_reminders_batch'
  )
order by proname;
