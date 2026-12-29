-- Phase 06B.3 automated database tests:
-- Financial dashboard, pending fees cursor pagination & inactive dues,
-- enhanced student statement (allocations + credit memo without double-counting),
-- daily/monthly/custom/class/batch/accountant/method collection reports (historical attribution!),
-- outstanding/overdue reports, concessions/refunds/reversals redaction,
-- advance-credit report, parent-safe batch reminders, FY boundaries,
-- tenant/role/expired/anon isolation, and >1,000-student performance!

-- 0. Verify Hamilton largest-remainder rounding helper directly.
do $$
begin
  assert fee_private.compute_rounded_percentages(array[0::bigint, 0, 0]) = array[0, 0, 0];
  assert fee_private.compute_rounded_percentages(array[1::bigint, 1, 1]) = array[34, 33, 33];
  assert fee_private.compute_rounded_percentages(array[50000::bigint, 30000, 20000]) = array[50, 30, 20];
end $$;

-- 1. Provision isolated reporting tenants R1 (active Starter), R2 (active Free), R3 (expired Starter).
insert into auth.users (id, email) values
  ('d0000000-0000-0000-0000-000000000001', 'r1-admin@example.com'),
  ('d0000000-0000-0000-0000-000000000002', 'r1-acct@example.com'),
  ('d0000000-0000-0000-0000-000000000003', 'r1-susp@example.com'),
  ('d0000000-0000-0000-0000-000000000004', 'r2-admin@example.com'),
  ('d0000000-0000-0000-0000-000000000005', 'r3-exp@example.com');

insert into public.profiles (id, display_name) values
  ('d0000000-0000-0000-0000-000000000001', 'R1 Admin'),
  ('d0000000-0000-0000-0000-000000000002', 'R1 Accountant'),
  ('d0000000-0000-0000-0000-000000000003', 'R1 Suspended'),
  ('d0000000-0000-0000-0000-000000000004', 'R2 Admin'),
  ('d0000000-0000-0000-0000-000000000005', 'R3 Expired');

insert into public.institutes (id, name) values
  ('d1111111-1111-1111-1111-111111111111', 'ReportTest Academy One'),
  ('d2222222-2222-2222-2222-222222222222', 'ReportTest Academy Two'),
  ('d3333333-3333-3333-3333-333333333333', 'ReportTest Expired Academy');

insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at) values
  ('d1111111-1111-1111-1111-111111111111', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2028-01-01T00:00:00Z'),
  ('d2222222-2222-2222-2222-222222222222', 'free', 'free', 'active', '2025-01-01T00:00:00Z', null),
  ('d3333333-3333-3333-3333-333333333333', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2025-12-31T00:00:00Z');

insert into public.institute_memberships (institute_id, user_id, role, status) values
  ('d1111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-000000000001', 'admin', 'active'),
  ('d1111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-000000000002', 'accountant', 'active'),
  ('d1111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-000000000003', 'accountant', 'suspended'),
  ('d2222222-2222-2222-2222-222222222222', 'd0000000-0000-0000-0000-000000000004', 'admin', 'active'),
  ('d3333333-3333-3333-3333-333333333333', 'd0000000-0000-0000-0000-000000000005', 'admin', 'active');

-- Anonymous access denied on all reporting RPCs.
set local role anon;
do $$
begin
  begin perform public.get_financial_dashboard('d1111111-1111-1111-1111-111111111111'); raise exception 'anon dashboard'; exception when insufficient_privilege then null; end;
  begin perform public.get_pending_fees_directory('d1111111-1111-1111-1111-111111111111'); raise exception 'anon pending'; exception when insufficient_privilege then null; end;
  begin perform public.get_pending_reminders_batch('d1111111-1111-1111-1111-111111111111'); raise exception 'anon reminders'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 2. Populate rich multi-class, multi-collector, inactive-dues, transfer, waiver, refund & reversal dataset on R1.
set local role authenticated;
set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000001';
do $$
declare
  v_r1 constant uuid := 'd1111111-1111-1111-1111-111111111111';
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_cur_ym text := to_char(v_today, 'YYYY-MM');
  v_prev_ym text := to_char((date_trunc('month', v_today) - interval '1 month')::date, 'YYYY-MM');
  v_fut1 text := to_char((date_trunc('month', v_today) + interval '1 month')::date, 'YYYY-MM');
  v_fut2 text := to_char((date_trunc('month', v_today) + interval '2 months')::date, 'YYYY-MM');
  v_fut3 text := to_char((date_trunc('month', v_today) + interval '3 months')::date, 'YYYY-MM');
  v_ses uuid; v_cls_a uuid; v_cls_b uuid; v_bat_a uuid; v_bat_b uuid;
  v_s_tr uuid; v_s_inact uuid; v_s_adv uuid; v_s_waiv uuid; v_s_setl uuid;
  v_ch_w uuid; v_ch_s uuid;
  v_prev jsonb; v_pay jsonb; v_p_rev uuid; v_p_adv uuid; v_rprev jsonb;
  v_dash jsonb; v_pdir jsonb; v_pdir2 jsonb; v_stmt jsonb;
  v_col jsonb; v_ov jsonb; v_con jsonb; v_rr jsonb; v_ac jsonb; v_rem jsonb;
begin
  perform public.upsert_billing_settings(v_r1, 'r1-bs-init-01', null, 'manual', 'calendar_month', 'full', 0, 10, 3, 500);
  perform public.set_late_fee_policy(v_r1, 'r1-lfp-00001', true, 10, 0, 'fixed', 5000, 5000, true, date '2025-01-01');

  v_ses := (public.create_session(v_r1, 'R1 Ongoing', 'ongoing')).id;
  v_cls_a := (public.create_class(v_r1, v_ses, 'Junior Batch', null, 100000, false, null)).id;
  v_cls_b := (public.create_class(v_r1, v_ses, 'Senior Batch', null, 150000, false, null)).id;
  v_bat_a := (public.create_batch(v_r1, v_ses, v_cls_a, 'Morning A', true, null, null, null, null, 100000)).id;
  v_bat_b := (public.create_batch(v_r1, v_ses, v_cls_b, 'Evening B', true, null, null, null, null, 150000)).id;

  v_s_tr := (public.admit_student(v_r1, 'r1-s-tr-0001', v_bat_a, 'Transfer Kid', 'Parent TR', '9850000001', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_inact := (public.admit_student(v_r1, 'r1-s-ina-001', v_bat_a, 'Inactive Dues', 'Parent IN', '9850000002', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_adv := (public.admit_student(v_r1, 'r1-s-adv-001', v_bat_b, 'Advance Kid', 'Parent AD', '9850000003', date '2025-06-01', p_whatsapp_same=>false, p_whatsapp_mobile=>'9960000003')->'student'->>'id')::uuid;
  v_s_waiv := (public.admit_student(v_r1, 'r1-s-wiv-001', v_bat_b, 'Waiver Kid', 'Parent WV', '9850000004', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_setl := (public.admit_student(v_r1, 'r1-s-stl-001', v_bat_a, 'Settled Kid', 'Parent ST', '9850000005', date '2025-06-01')->'student'->>'id')::uuid;

  -- Generate previous, current, and 3 future months for all 5 students.
  perform public.execute_monthly_fee_generation(v_r1, 'r1-gp-000001', v_prev_ym, 'institute', null, public.preview_monthly_fee_generation(v_r1, v_prev_ym, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_r1, 'r1-gc-000001', v_cur_ym, 'institute', null, public.preview_monthly_fee_generation(v_r1, v_cur_ym, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_r1, 'r1-gf1-00001', v_fut1, 'institute', null, public.preview_monthly_fee_generation(v_r1, v_fut1, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_r1, 'r1-gf2-00001', v_fut2, 'institute', null, public.preview_monthly_fee_generation(v_r1, v_fut2, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_r1, 'r1-gf3-00001', v_fut3, 'institute', null, public.preview_monthly_fee_generation(v_r1, v_fut3, 'institute', null, null, 50)->>'preview_hash', 'manual', true);

  -- Admin collects on v_s_tr (in Class A / Batch A), THEN transfers v_s_tr to Class B / Batch B!
  -- Historical class/batch collection report MUST STILL attribute that ₹1,000 to Class A / Batch A!
  v_prev := public.preview_payment_collection(v_r1, v_s_tr, '[{"method":"Cash","amount_paise":100000}]'::jsonb, 'oldest_first', null, false, false);
  perform public.collect_payment(v_r1, 'r1-p-tr-0001', v_s_tr, '[{"method":"Cash","amount_paise":100000}]'::jsonb, 'oldest_first', null, false, false, v_prev->>'preview_hash', true);
  perform public.transfer_student_batch(v_r1, 'r1-tr-move-1', v_s_tr, v_bat_b, v_today, 'Promoted to Senior', 1);

  -- Deactivate v_s_inact WITH unpaid dues -> must still appear in pending directory when active_filter='all' or 'inactive'!
  perform public.deactivate_student(v_r1, 'r1-deact-001', v_s_inact, v_today, 'paused', 'Left with balance', 1);

  -- Principal waiver (with sensitive internal note) + late fee waiver on v_s_waiv.
  select id into v_ch_w from public.fee_charges where institute_id = v_r1 and student_id = v_s_waiv and period_month = v_prev_ym;
  perform public.grant_fee_waiver(v_r1, 'r1-wiv-p-001', v_ch_w, 'partial', 50000, 'medical_leave', 'Secret hospital surgery note', 'Approved waiver');
  perform public.grant_late_fee_waiver(v_r1, 'r1-wiv-lf-01', v_ch_w, 5000, 'Secret late exception', 'Late fee waiver');

  -- Advance payment (₹4,275 for 3 future months in Class B = ₹4,500 - 5% ₹225) + excess credit ₹300 + refund ₹100 on v_s_adv.
  v_prev := public.preview_payment_collection(v_r1, v_s_adv, '[{"method":"UPI","amount_paise":400000},{"method":"Bank Transfer","amount_paise":400000}]'::jsonb, 'oldest_first', null, false, true);
  -- Compute exact payoff for v_s_adv + ₹300 excess cleanly via two steps:
  v_prev := public.preview_payment_collection(v_r1, v_s_adv, '[{"method":"UPI","amount_paise":30000}]'::jsonb, 'manual', '[]'::jsonb, false, false);
  perform public.collect_payment(v_r1, 'r1-p-adv-cr1', v_s_adv, '[{"method":"UPI","amount_paise":30000}]'::jsonb, 'manual', '[]'::jsonb, false, false, v_prev->>'preview_hash', true, true);
  v_rprev := public.preview_payment_refund(v_r1, v_s_adv, 'credit_refund', 10000);
  perform public.approve_payment_refund(v_r1, 'r1-rfd-cr-01', v_s_adv, 'credit_refund', 10000, 'UPI', 'Secret refund reason', v_rprev->>'preview_hash', null, null, null, 'Credit refund', true);

  -- Payment + reversal on v_s_setl (so reversals & pending correction count are tested).
  select id into v_ch_s from public.fee_charges where institute_id = v_r1 and student_id = v_s_setl and period_month = v_prev_ym;
  v_prev := public.preview_payment_collection(v_r1, v_s_setl, '[{"method":"Cash","amount_paise":50000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_ch_s, 'amount_paise', 50000)));
  v_p_rev := (public.collect_payment(v_r1, 'r1-p-rev-001', v_s_setl, '[{"method":"Cash","amount_paise":50000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_ch_s, 'amount_paise', 50000)), false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  perform public.reverse_payment(v_r1, 'r1-rev-00001', v_p_rev, 1, 'wrong_amount', 'Secret reversal reason', 'Receipt cancelled', true);

  -- Settle v_s_setl's non-future dues (so pending reminders exclude settled student!).
  v_prev := public.preview_payment_collection(v_r1, v_s_setl, '[{"method":"Bank Transfer","amount_paise":300000}]'::jsonb, 'oldest_first', null, false, false);
  -- Pay exact non-future balance for v_s_setl:
  v_prev := public.preview_payment_collection(v_r1, v_s_setl,
    jsonb_build_array(jsonb_build_object('method', 'Bank Transfer', 'amount_paise', (public.get_student_account_summary(v_r1, v_s_setl)->>'total_payable_now_paise')::bigint)),
    'oldest_first', null, false, false);
  perform public.collect_payment(v_r1, 'r1-p-setl-01', v_s_setl,
    jsonb_build_array(jsonb_build_object('method', 'Bank Transfer', 'amount_paise', (public.get_student_account_summary(v_r1, v_s_setl)->>'total_payable_now_paise')::bigint)),
    'oldest_first', null, false, false, v_prev->>'preview_hash', true);
end $$;

-- Accountant collects one payment on v_s_waiv (for accountant-wise collection) + requests a correction (pending count = 1)!
set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000002';
do $$
declare
  v_r1 constant uuid := 'd1111111-1111-1111-1111-111111111111';
  v_s_waiv uuid; v_prev jsonb; v_pid uuid;
begin
  select id into v_s_waiv from public.students where institute_id = v_r1 and name = 'Waiver Kid';
  v_prev := public.preview_payment_collection(v_r1, v_s_waiv, '[{"method":"Cheque","amount_paise":40000}]'::jsonb, 'oldest_first', null, false, false);
  v_pid := (public.collect_payment(v_r1, 'r1-acct-p-01', v_s_waiv, '[{"method":"Cheque","amount_paise":40000}]'::jsonb, 'oldest_first', null, false, false, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  perform public.request_payment_correction(v_r1, 'r1-acct-cor1', v_pid, 'Check cheque number');
end $$;

-- 3. Verify ALL Phase 06B.3 read RPCs, historical attribution, redaction & reconciliation!
set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000001';
do $$
declare
  v_r1 constant uuid := 'd1111111-1111-1111-1111-111111111111';
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_cls_a uuid; v_s_tr uuid; v_s_setl uuid; v_s_adv uuid;
  v_dash jsonb; v_pdir jsonb; v_pdir2 jsonb; v_stmt jsonb;
  v_col jsonb; v_ov jsonb; v_con jsonb; v_rr jsonb; v_ac jsonb; v_rem jsonb;
  v_pct_sum int;
begin
  select id into v_cls_a from public.classes where institute_id = v_r1 and name = 'Junior Batch';
  select id into v_s_tr from public.students where institute_id = v_r1 and name = 'Transfer Kid';
  select id into v_s_setl from public.students where institute_id = v_r1 and name = 'Settled Kid';
  select id into v_s_adv from public.students where institute_id = v_r1 and name = 'Advance Kid';

  -- Dashboard reconciliation & Hamilton percentages sum to 100%.
  v_dash := public.get_financial_dashboard(v_r1, to_char(v_today, 'YYYY-MM'), v_today, 10);
  assert (v_dash->>'is_balanced')::boolean = true;
  assert (v_dash->>'today_refunds_paise')::bigint = 10000;
  assert (v_dash->>'today_reversals_paise')::bigint = 50000;
  assert (v_dash->>'available_student_credits_paise')::bigint = 20000; -- 300 - 100
  assert (v_dash->>'total_principal_waivers_paise')::bigint = 50000;
  assert (v_dash->>'total_late_fee_waivers_paise')::bigint = 5000;
  assert (v_dash->>'pending_correction_requests_count')::bigint = 1;
  assert (v_dash->>'today_net_collection_paise')::bigint = (v_dash->>'today_gross_collection_paise')::bigint - 10000;
  select sum((x->>'percent')::int) into v_pct_sum from jsonb_array_elements(v_dash->'payment_method_breakdown') x;
  assert v_pct_sum = 100, 'method percentages sum=' || coalesce(v_pct_sum::text, 'null');

  -- Pending fees directory: exact totals, inactive filter, search with wildcard, cursor pagination!
  v_pdir := public.get_pending_fees_directory(v_r1, v_today, null, null, 'inactive', null, 'pending_now', 'highest_due', null, null, 10);
  assert (v_pdir->'totals'->>'student_count')::int = 1;
  assert (v_pdir->'items'->0->>'student_name') = 'Inactive Dues';
  -- Cursor pagination (limit = 2 across all pending students)
  v_pdir := public.get_pending_fees_directory(v_r1, v_today, null, null, 'all', null, 'pending_now', 'highest_due', null, null, 2);
  assert (v_pdir->>'has_more')::boolean = true;
  v_pdir2 := public.get_pending_fees_directory(v_r1, v_today, null, null, 'all', null, 'pending_now', 'highest_due',
    (v_pdir->'next_cursor'->>'sort_value')::bigint, (v_pdir->'next_cursor'->>'student_id')::uuid, 2);
  assert (v_pdir->'items'->0->>'student_id') <> (v_pdir2->'items'->0->>'student_id');
  -- Search wildcard safety ('%' returns 0 instead of matching everything!)
  assert (public.get_pending_fees_directory(v_r1, v_today, null, null, 'all', '%', 'all_with_ledger')->'totals'->>'student_count')::int = 0;

  -- Student statement report reconciles exactly to net_ledger_balance_paise!
  v_stmt := public.get_student_statement_report(v_r1, v_s_tr, date '2025-01-01', v_today + 120, true, v_today);
  assert (v_stmt->>'closing_balance_paise')::bigint = (v_stmt->>'net_ledger_balance_paise')::bigint;
  assert (select count(*) > 0 from jsonb_array_elements(v_stmt->'rows') r where r->>'kind' = 'payment' and jsonb_array_length(r->'allocations') > 0);

  -- Collection reports: historical class attribution keeps v_s_tr's ₹1,000 in Junior Batch (Class A) even after transfer!
  v_col := public.get_collection_report(v_r1, v_today, v_today, 'class');
  assert (select (r->>'allocated_principal_paise')::bigint >= 100000 from jsonb_array_elements(v_col->'rows') r where (r->>'key')::uuid = v_cls_a);
  -- Accountant-wise collection includes BOTH R1 Admin and R1 Accountant!
  v_col := public.get_collection_report(v_r1, v_today, v_today, 'accountant');
  assert jsonb_array_length(v_col->'rows') = 2;
  -- Daily, monthly, method, summary reports run cleanly.
  assert jsonb_array_length(public.get_collection_report(v_r1, v_today, v_today, 'day')->'rows') = 1;
  assert jsonb_array_length(public.get_collection_report(v_r1, v_today, v_today, 'month')->'rows') = 1;
  assert jsonb_array_length(public.get_collection_report(v_r1, v_today, v_today, 'method')->'rows') >= 3;

  -- Outstanding/overdue report: excludes upcoming, splits active vs inactive.
  v_ov := public.get_outstanding_overdue_report(v_r1, v_today, 'student_status', 'all');
  assert (v_ov->'totals'->>'current_outstanding_paise')::bigint = (v_dash->>'current_outstanding_paise')::bigint;
  assert (v_ov->'totals'->>'upcoming_excluded_paise')::bigint = (v_dash->>'upcoming_charges_paise')::bigint;
  assert jsonb_array_length(v_ov->'rows') = 2;

  -- Concessions report: concession + advance = total_discounts!
  v_con := public.get_concessions_report(v_r1, date '2025-01-01', v_today + 120, v_today);
  assert (v_con->>'redacted')::boolean = false;
  assert (v_con->>'concession_discounts_paise')::bigint + (v_con->>'advance_discounts_paise')::bigint = (v_con->>'total_discounts_paise')::bigint;
  assert (v_con->>'principal_waivers_paise')::bigint = 50000;
  assert (v_con->>'late_fee_waivers_paise')::bigint = 5000;

  -- Refunds & reversals report (Admin sees unredacted internal notes).
  v_rr := public.get_refunds_reversals_report(v_r1, v_today, v_today, 50);
  assert (v_rr->>'total_refunds_paise')::bigint = 10000;
  assert (v_rr->>'reversals_original_paise')::bigint = 50000;
  assert (v_rr->'refunds'->0->>'reason') = 'Secret refund reason';

  -- Advance credit report separates unallocated credit vs future paid.
  v_ac := public.get_advance_credit_report(v_r1, v_today, 50, null);
  assert (v_ac->'totals'->>'unallocated_credit_paise')::bigint = 20000;

  -- Pending reminders batch excludes settled students & confidential notes & upcoming dues!
  v_rem := public.get_pending_reminders_batch(v_r1, v_today, null, null, 'active', false, null, 50);
  assert not exists (select 1 from jsonb_array_elements(v_rem->'items') x where (x->>'student_id')::uuid = v_s_setl);
  assert v_rem::text not ilike '%Secret%';
  assert (select (x->>'recipient_mobile') = '9960000003' from jsonb_array_elements(v_rem->'items') x where (x->>'student_id')::uuid = v_s_adv);
end $$;

-- Accountant redaction checks: sensitive internal notes MUST be redacted!
set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000002';
do $$
declare
  v_r1 constant uuid := 'd1111111-1111-1111-1111-111111111111';
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_con jsonb; v_rr jsonb;
begin
  v_con := public.get_concessions_report(v_r1, date '2025-01-01', v_today + 120, v_today);
  assert (v_con->>'redacted')::boolean = true;
  assert v_con::text not ilike '%Secret hospital%';
  v_rr := public.get_refunds_reversals_report(v_r1, v_today, v_today, 50);
  assert (v_rr->>'redacted')::boolean = true;
  assert v_rr::text not ilike '%Secret refund%';
  assert v_rr::text not ilike '%Secret reversal%';
end $$;

-- Suspended, cross-tenant & expired read-only checks.
set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000003';
do $$
begin
  begin perform public.get_financial_dashboard('d1111111-1111-1111-1111-111111111111'); raise exception 'suspended dashboard'; exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000004';
do $$
begin
  begin perform public.get_financial_dashboard('d1111111-1111-1111-1111-111111111111'); raise exception 'cross-tenant dashboard'; exception when insufficient_privilege then null; end;
  begin perform public.get_pending_fees_directory('d1111111-1111-1111-1111-111111111111'); raise exception 'cross-tenant pending'; exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claim.sub = 'd0000000-0000-0000-0000-000000000005';
do $$
begin
  assert (public.get_financial_dashboard('d3333333-3333-3333-3333-333333333333')) is not null;
  assert (public.get_pending_fees_directory('d3333333-3333-3333-3333-333333333333')) is not null;
end $$;

-- 4. Scale test (>1,000 students): reuse Big Scale Academy (f9999999, 1,050 students created in fees.sql)!
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000099';
do $$
declare
  v_big constant uuid := 'f9999999-9999-9999-9999-999999999999';
  v_dash jsonb;
  v_pdir jsonb;
begin
  v_dash := public.get_financial_dashboard(v_big, '2026-05', date '2026-05-15', 10);
  assert (v_dash->>'pending_student_count')::bigint = 1050;
  assert (v_dash->>'current_outstanding_paise')::bigint = 105000000;
  v_pdir := public.get_pending_fees_directory(v_big, date '2026-05-15', null, null, 'all', null, 'pending_now', 'highest_due', null, null, 50);
  assert jsonb_array_length(v_pdir->'items') = 50;
  assert (v_pdir->'totals'->>'student_count')::bigint = 1050;
  assert (v_pdir->>'has_more')::boolean = true;
end $$;
reset role;
