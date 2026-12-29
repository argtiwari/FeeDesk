-- Phase 06B.2 automated database tests:
-- Transactional payment collection, splits, oldest-first & manual allocations,
-- advance payments & discounts, credit ledger & chronological reversal safety,
-- multi-step partial advance refunds, corrections, permanent receipts, FY rollover,
-- duplicate warnings vs idempotency, WhatsApp contracts, reconciliation & security.

-- 0. Verify NO permanent PDF, image, or bytea blob columns exist in Phase 06B.2 tables.
do $$
begin
  assert not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name in (
        'institute_receipt_profiles', 'payments', 'payment_splits', 'payment_allocations',
        'receipt_snapshots', 'student_credit_ledger', 'payment_refunds', 'payment_refund_items',
        'payment_correction_requests'
      )
      and data_type = 'bytea'
  );
end $$;

-- 1. Verify FY rollover numbering (31 Mar -> 2025-26, 1 Apr -> 2026-27) & never reused.
do $$
declare
  v_inst uuid := 'f5555555-5555-5555-5555-555555555555';
  r1 text; r2 text; r3 text;
begin
  insert into public.institutes (id, name) values (v_inst, 'FY Rollover Test');
  r1 := fee_private.next_receipt_no(v_inst, date '2026-03-31');
  r2 := fee_private.next_receipt_no(v_inst, date '2026-04-01');
  r3 := fee_private.next_receipt_no(v_inst, date '2026-04-02');
  assert r1 = 'RCP-2025-26-00001', 'got ' || r1;
  assert r2 = 'RCP-2026-27-00001', 'got ' || r2;
  assert r3 = 'RCP-2026-27-00002', 'got ' || r3;
end $$;

-- 2. Provision isolated payment test tenants P1 (Starter), P2 (Free), P3 (Expired Starter).
insert into auth.users (id, email) values
  ('c0000000-0000-0000-0000-000000000001', 'p1-admin@example.com'),
  ('c0000000-0000-0000-0000-000000000002', 'p1-acct@example.com'),
  ('c0000000-0000-0000-0000-000000000003', 'p1-susp@example.com'),
  ('c0000000-0000-0000-0000-000000000004', 'p2-admin@example.com'),
  ('c0000000-0000-0000-0000-000000000005', 'p3-exp@example.com');

insert into public.profiles (id, display_name) values
  ('c0000000-0000-0000-0000-000000000001', 'P1 Admin'),
  ('c0000000-0000-0000-0000-000000000002', 'Neha Accountant'),
  ('c0000000-0000-0000-0000-000000000003', 'P1 Suspended'),
  ('c0000000-0000-0000-0000-000000000004', 'P2 Admin'),
  ('c0000000-0000-0000-0000-000000000005', 'P3 Expired');

insert into public.institutes (id, name) values
  ('c1111111-1111-1111-1111-111111111111', 'PayTest Academy One'),
  ('c2222222-2222-2222-2222-222222222222', 'PayTest Academy Two'),
  ('c3333333-3333-3333-3333-333333333333', 'PayTest Expired Academy');

insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at) values
  ('c1111111-1111-1111-1111-111111111111', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2028-01-01T00:00:00Z'),
  ('c2222222-2222-2222-2222-222222222222', 'free', 'free', 'active', '2025-01-01T00:00:00Z', null),
  ('c3333333-3333-3333-3333-333333333333', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2025-12-31T00:00:00Z');

insert into public.institute_memberships (institute_id, user_id, role, status) values
  ('c1111111-1111-1111-1111-111111111111', 'c0000000-0000-0000-0000-000000000001', 'admin', 'active'),
  ('c1111111-1111-1111-1111-111111111111', 'c0000000-0000-0000-0000-000000000002', 'accountant', 'active'),
  ('c1111111-1111-1111-1111-111111111111', 'c0000000-0000-0000-0000-000000000003', 'accountant', 'suspended'),
  ('c2222222-2222-2222-2222-222222222222', 'c0000000-0000-0000-0000-000000000004', 'admin', 'active'),
  ('c3333333-3333-3333-3333-333333333333', 'c0000000-0000-0000-0000-000000000005', 'admin', 'active');

-- Anonymous access denied completely.
set local role anon;
do $$
begin
  begin perform public.get_financial_reconciliation('c1111111-1111-1111-1111-111111111111'); raise exception 'anon recon'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.payments; raise exception 'anon read payments'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 3. Core end-to-end payment, receipt, credit, reversal, refund & reconciliation checks as P1 Admin.
set local role authenticated;
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000001';

do $$
declare
  v_t1 constant uuid := 'c1111111-1111-1111-1111-111111111111';
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_cur_ym text := to_char(v_today, 'YYYY-MM');
  v_cur_late bigint := case when extract(day from v_today)::int > 10 then 5000::bigint else 0::bigint end;
  v_dues_total bigint := 205000::bigint + case when extract(day from v_today)::int > 10 then 5000::bigint else 0::bigint end;
  v_prev_ym text := to_char((date_trunc('month', v_today) - interval '1 month')::date, 'YYYY-MM');
  v_fut1 text := to_char((date_trunc('month', v_today) + interval '1 month')::date, 'YYYY-MM');
  v_fut2 text := to_char((date_trunc('month', v_today) + interval '2 months')::date, 'YYYY-MM');
  v_fut3 text := to_char((date_trunc('month', v_today) + interval '3 months')::date, 'YYYY-MM');
  v_ses uuid; v_cls uuid; v_ba uuid; v_bb uuid;
  v_s_alloc uuid; v_s_adv uuid; v_s_cred uuid; v_s_late uuid; v_s_settled uuid;
  v_c_prev uuid; v_c_cur uuid; v_c_f1 uuid; v_c_f2 uuid; v_c_f3 uuid;
  v_c_late uuid; v_c_f1_ref uuid;
  v_prev jsonb; v_pay jsonb; v_pay_replay jsonb; v_p1 uuid; v_p2 uuid;
  v_p_adv uuid; v_p_adv_ref uuid; v_p_rep uuid; v_p_cred_a uuid; v_p_cred_b uuid; v_p_late uuid;
  v_ref_prev jsonb; v_ref_res jsonb;
  v_snap jsonb; v_stmt jsonb; v_recon jsonb; v_share jsonb; v_rem jsonb;
  v_ver bigint;
  v_old_snap jsonb;
begin
  -- Direct DML denied even for Admin.
  begin
    insert into public.payments (institute_id, receipt_no, financial_year, student_id, paid_on, total_received_paise, allocation_mode, collected_by, collector_name)
    values (v_t1, 'RCP-2026-27-99999', '2026-27', gen_random_uuid(), v_today, 100, 'oldest_first', auth.uid(), 'Hack');
    raise exception 'direct insert payments allowed';
  exception when insufficient_privilege then null; end;

  -- Reject data-URI logo_ref on receipt profile.
  begin
    perform public.upsert_institute_receipt_profile(v_t1, 'rp-bad-logo-1', null, 'PayTest', null, null, null, 'data:image/png;base64,AAAA');
    raise exception 'data URI logo accepted';
  exception when check_violation then null; end;

  perform public.upsert_institute_receipt_profile(v_t1, 'rp-init-00001', null, 'PayTest Academy One', 'Sector 62, Noida', '9810011223', 'fees@paytest.example', 'institutes/c1/logo-v1.png', 'Thank you');
  -- Billing settings: advance discount 5% for >= 3 future tuition months, due day 10.
  perform public.upsert_billing_settings(v_t1, 'p1-bs-init-01', null, 'manual', 'calendar_month', 'full', 0, 10, 3, 500);
  -- Late fee policy: fixed ₹50 on overdue charges (enabled from 2025-01-01).
  perform public.set_late_fee_policy(v_t1, 'p1-lfp-000001', true, 10, 0, 'fixed', 5000, 5000, true, date '2025-01-01');

  v_ses := (public.create_session(v_t1, 'Pay Ongoing', 'ongoing')).id;
  v_cls := (public.create_class(v_t1, v_ses, 'Pay Class', null, 100000, false, null)).id;
  v_ba := (public.create_batch(v_t1, v_ses, v_cls, 'Batch Alpha', true, null, null, null, null, 100000)).id;
  v_bb := (public.create_batch(v_t1, v_ses, v_cls, 'Batch Beta', false, null, null, null, null, 100000)).id;

  v_s_alloc := (public.admit_student(v_t1, 'p-s-alloc-001', v_ba, 'Aarav Original', 'Rakesh Singh', '9811111111', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_adv := (public.admit_student(v_t1, 'p-s-adv-00001', v_ba, 'Adv Student', 'Parent Adv', '9811111112', date '2025-06-01', p_whatsapp_same=>false, p_whatsapp_mobile=>'9922222222')->'student'->>'id')::uuid;
  v_s_cred := (public.admit_student(v_t1, 'p-s-cred-0001', v_ba, 'Credit Student', 'Parent Cred', '9811111113', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_late := (public.admit_student(v_t1, 'p-s-late-0001', v_ba, 'Late Student', 'Parent Late', '9811111114', date '2025-06-01')->'student'->>'id')::uuid;
  v_s_settled := (public.admit_student(v_t1, 'p-s-setl-0001', v_ba, 'Settled Student', 'Parent Settled', '9811111115', date '2025-06-01')->'student'->>'id')::uuid;

  -- Generate charges: previous month, current month, 3 future months.
  perform public.execute_monthly_fee_generation(v_t1, 'pg-prev-00001', v_prev_ym, 'institute', null,
    public.preview_monthly_fee_generation(v_t1, v_prev_ym, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t1, 'pg-cur-000001', v_cur_ym, 'institute', null,
    public.preview_monthly_fee_generation(v_t1, v_cur_ym, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t1, 'pg-fut1-00001', v_fut1, 'institute', null,
    public.preview_monthly_fee_generation(v_t1, v_fut1, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t1, 'pg-fut2-00001', v_fut2, 'institute', null,
    public.preview_monthly_fee_generation(v_t1, v_fut2, 'institute', null, null, 50)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t1, 'pg-fut3-00001', v_fut3, 'institute', null,
    public.preview_monthly_fee_generation(v_t1, v_fut3, 'institute', null, null, 50)->>'preview_hash', 'manual', true);

  -- (A) Oldest-dues-first partial + split payment (prev ₹1,000 + ₹50 late = ₹1,050; cur is also overdue after the 10th!)
  v_prev := public.preview_payment_collection(v_t1, v_s_alloc, '[{"method":"Cash","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true);
  assert (v_prev->>'previous_dues_before_paise')::bigint = case when v_cur_late > 0 then v_dues_total else 105000 end;
  begin
    perform public.preview_payment_collection(v_t1, v_s_alloc, '[{"method":"Cash","amount_paise":0}]');
    raise exception 'zero split allowed';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.preview_payment_collection(v_t1, v_s_alloc, '[{"method":"UPI","amount_paise":-1}]');
    raise exception 'negative split allowed';
  exception when invalid_parameter_value then null; end;
  -- Must require explicit confirmation!
  begin
    perform public.collect_payment(v_t1, 'pay-unconf-01', v_s_alloc, '[{"method":"Cash","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', false);
    raise exception 'unconfirmed payment allowed';
  exception when invalid_parameter_value then null; end;
  -- Stale preview hash rejected!
  begin
    perform public.collect_payment(v_t1, 'pay-stale-001', v_s_alloc, '[{"method":"Cash","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, 'deadbeef', true);
    raise exception 'stale payment preview allowed';
  exception when serialization_failure then null; end;

  v_pay := public.collect_payment(v_t1, 'pay-alloc-001', v_s_alloc, '[{"method":"Cash","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true);
  v_p1 := (v_pay->>'payment_id')::uuid;
  assert (v_pay->>'receipt_no') ~ '^RCP-[0-9]{4}-[0-9]{2}-00001$';
  assert (v_pay->>'replayed')::boolean = false;

  -- Idempotent retry returns exact same receipt without double charging!
  v_pay_replay := public.collect_payment(v_t1, 'pay-alloc-001', v_s_alloc, '[{"method":"Cash","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true);
  assert (v_pay_replay->>'replayed')::boolean = true;
  assert (v_pay_replay->>'receipt_no') = (v_pay->>'receipt_no');

  -- Conflicting idempotency key reuse rejected (22023)!
  begin
    perform public.collect_payment(v_t1, 'pay-alloc-001', v_s_alloc, '[{"method":"UPI","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true);
    raise exception 'conflicting idempotency key allowed';
  exception when invalid_parameter_value then null; end;

  -- Duplicate business-payment warning within 10 minutes (different request key, same ₹600 amount)!
  v_prev := public.preview_payment_collection(v_t1, v_s_alloc, '[{"method":"UPI","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true);
  assert (v_prev->'duplicate_warning'->>'found')::boolean = true;
  assert (v_prev->'duplicate_warning'->>'receipt_no') = (v_pay->>'receipt_no');
  begin
    perform public.collect_payment(v_t1, 'pay-dup-warn1', v_s_alloc, '[{"method":"UPI","amount_paise":60000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true, false, false);
    raise exception 'duplicate payment warning bypassed';
  exception when check_violation then null; end;
  -- Explicit duplicate confirmation allows legitimate second split payment (UPI ₹450 + Bank ₹550 = ₹1,000)!
  v_prev := public.preview_payment_collection(v_t1, v_s_alloc, '[{"method":"UPI","amount_paise":45000,"reference":"UPI-001"},{"method":"Bank Transfer","amount_paise":55000,"reference":"NEFT-009"}]'::jsonb, 'oldest_first', null, false, true);
  v_pay := public.collect_payment(v_t1, 'pay-alloc-002', v_s_alloc, '[{"method":"UPI","amount_paise":45000,"reference":"UPI-001"},{"method":"Bank Transfer","amount_paise":55000,"reference":"NEFT-009"}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true);
  v_p2 := (v_pay->>'payment_id')::uuid;
  assert (select count(*) = 2 from public.payment_splits where payment_id = v_p2);

  -- Capture original snapshot of p1, then mutate student name, transfer batch & change receipt branding -> p1 snapshot MUST NOT drift!
  v_old_snap := (public.get_receipt_snapshot(v_t1, v_p1))->'snapshot';
  perform public.update_student_profile(v_t1, 'upd-aarav-001', v_s_alloc, 1, 'Aarav Renamed', 'Rakesh Renamed', '9811111111', date '2025-06-01');
  perform public.transfer_student_batch(v_t1, 'tr-aarav-0001', v_s_alloc, v_bb, v_today, 'Moved batch', 2);
  select version into v_ver from public.institute_receipt_profiles where institute_id = v_t1;
  perform public.upsert_institute_receipt_profile(v_t1, 'rp-upd-000002', v_ver, 'Renamed Academy', 'New Addr', '9999999999', 'new@paytest.example', 'institutes/c1/logo-v2.png', 'New footer');
  v_snap := public.get_receipt_snapshot(v_t1, v_p1);
  assert (v_snap->'snapshot'->>'student_name') = 'Aarav Original';
  assert (v_snap->'snapshot'->>'batch_name') = 'Batch Alpha';
  assert (v_snap->'snapshot'->>'institute_name') = 'PayTest Academy One';
  assert (v_snap->'snapshot'->>'institute_logo_ref') = 'institutes/c1/logo-v1.png';
  assert (v_snap->'snapshot') = v_old_snap;

  -- (B) Manual allocation validation: duplicate charge, overpay, foreign charge rejected!
  select id into v_c_prev from public.fee_charges where institute_id = v_t1 and student_id = v_s_late and period_month = v_prev_ym;
  select id into v_c_cur from public.fee_charges where institute_id = v_t1 and student_id = v_s_late and period_month = v_cur_ym;
  begin
    perform public.preview_payment_collection(v_t1, v_s_late, '[{"method":"Cash","amount_paise":200000}]'::jsonb, 'manual',
      jsonb_build_array(jsonb_build_object('charge_id', v_c_prev, 'amount_paise', 50000), jsonb_build_object('charge_id', v_c_prev, 'amount_paise', 50000)));
    raise exception 'duplicate manual charge allowed';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.preview_payment_collection(v_t1, v_s_late, '[{"method":"Cash","amount_paise":200000}]'::jsonb, 'manual',
      jsonb_build_array(jsonb_build_object('charge_id', v_c_prev, 'amount_paise', 150000)));
    raise exception 'manual overpay allowed';
  exception when check_violation then null; end;

  -- (C) Principal paid (₹1,000), late fee (₹50) remains outstanding!
  v_prev := public.preview_payment_collection(v_t1, v_s_late, '[{"method":"Cash","amount_paise":100000}]'::jsonb, 'manual',
    jsonb_build_array(jsonb_build_object('charge_id', v_c_prev, 'amount_paise', 100000)));
  v_p_late := (public.collect_payment(v_t1, 'pay-late-p001', v_s_late, '[{"method":"Cash","amount_paise":100000}]'::jsonb, 'manual',
    jsonb_build_array(jsonb_build_object('charge_id', v_c_prev, 'amount_paise', 100000)), false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  assert (select paid_principal_paise = 100000 and assessed_late_paise = 5000 and paid_late_paise = 0 from public.fee_charges where id = v_c_prev);
  assert (
    select (c->>'principal_balance_paise')::bigint = 0 and (c->>'late_fee_balance_paise')::bigint = 5000
    from jsonb_array_elements(public.get_student_account_summary(v_t1, v_s_late)->'charges') c
    where (c->>'id')::uuid = v_c_prev
  );

  -- (D) Advance payment (3 future tuition months @ ₹1,000 = ₹3,000 -> 5% discount ₹150 = ₹2,850 paid!)
  -- First pay prev + cur for v_s_adv so only 3 future months remain.
  v_prev := public.preview_payment_collection(v_t1, v_s_adv, jsonb_build_array(jsonb_build_object('method', 'UPI', 'amount_paise', v_dues_total)), 'oldest_first', null, false, false);
  perform public.collect_payment(v_t1, 'pay-adv-dues1', v_s_adv, jsonb_build_array(jsonb_build_object('method', 'UPI', 'amount_paise', v_dues_total)), 'oldest_first', null, false, false, v_prev->>'preview_hash', true);
  select id into v_c_f1 from public.fee_charges where institute_id = v_t1 and student_id = v_s_adv and period_month = v_fut1;
  select id into v_c_f2 from public.fee_charges where institute_id = v_t1 and student_id = v_s_adv and period_month = v_fut2;
  select id into v_c_f3 from public.fee_charges where institute_id = v_t1 and student_id = v_s_adv and period_month = v_fut3;
  begin
    perform public.preview_payment_collection(v_t1, v_s_adv, '[{"method":"Cash","amount_paise":1}]', 'manual',
      jsonb_build_array(jsonb_build_object('charge_id', v_c_f1, 'amount_paise', 1)), false, false);
    raise exception 'future exclusion ignored';
  exception when invalid_parameter_value then null; end;
  v_prev := public.preview_payment_collection(v_t1, v_s_adv, '[{"method":"Bank Transfer","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true);
  assert (v_prev->>'advance_discount_paise')::bigint = 15000;
  assert (v_prev->>'advance_discount_months')::int = 3;
  assert (v_prev->>'credit_added_paise')::bigint = 0;
  v_p_adv := (public.collect_payment(v_t1, 'pay-adv-3m-01', v_s_adv, '[{"method":"Bank Transfer","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  assert (select discount_paise = 5000 and paid_principal_paise = 95000 from public.fee_charges where id = v_c_f1);
  assert (select discount_paise = 5000 and paid_principal_paise = 95000 from public.fee_charges where id = v_c_f3);

  -- Full reversal of advance payment reverses ALL ₹150 advance discounts cleanly!
  perform public.reverse_payment(v_t1, 'rev-adv-00001', v_p_adv, 1, 'mode_correction', 'Re-issue via UPI', 'Receipt cancelled for mode correction', true);
  assert (select status = 'cancelled' from public.payments where id = v_p_adv);
  assert (select discount_paise = 0 and paid_principal_paise = 0 from public.fee_charges where id = v_c_f1);
  assert (select discount_paise = 0 and paid_principal_paise = 0 from public.fee_charges where id = v_c_f3);
  -- Duplicate reversal rejected!
  begin
    perform public.reverse_payment(v_t1, 'rev-adv-00002', v_p_adv, null, 'other', 'Second reverse', 'Cancelled', true);
    raise exception 'double reversal allowed';
  exception when check_violation then null; end;

  -- Replacement payment links to cancelled receipt without modifying original snapshot!
  v_prev := public.preview_payment_collection(v_t1, v_s_adv, '[{"method":"UPI","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true);
  v_pay := public.collect_payment(v_t1, 'pay-adv-rep01', v_s_adv, '[{"method":"UPI","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true, false, false, null, v_p_adv);
  v_p_adv_ref := (v_pay->>'payment_id')::uuid;
  v_snap := public.get_receipt_snapshot(v_t1, v_p_adv);
  assert (v_snap->>'status') = 'cancelled';
  assert (v_snap->>'effective_received_paise')::bigint = 0;
  assert (v_snap->>'original_amount_paise')::bigint = 285000;
  assert (v_snap->>'replacement_receipt_no') = (v_pay->>'receipt_no');

  -- Multi-step partial advance refund on M3: ₹400 claws back ₹150 discount (3->2 months); next ₹550 has ZERO double-clawback!
  v_ref_prev := public.preview_payment_refund(v_t1, v_s_adv, 'advance_payment_refund', 40000, v_p_adv_ref, v_c_f3);
  assert (v_ref_prev->>'advance_discount_clawback_paise')::bigint = 15000;
  assert (v_ref_prev->>'reopened_other_charges_paise')::bigint = 10000;
  v_ref_res := public.approve_payment_refund(v_t1, 'rfd-adv-p1-01', v_s_adv, 'advance_payment_refund', 40000, 'UPI', 'Partial cancel', v_ref_prev->>'preview_hash', v_p_adv_ref, v_c_f3, 'RFD-UPI-1', 'Approved refund', true);
  assert (select paid_principal_paise = 55000 and discount_paise = 0 from public.fee_charges where id = v_c_f3);
  assert (select paid_principal_paise = 95000 and discount_paise = 0 from public.fee_charges where id = v_c_f1);

  v_ref_prev := public.preview_payment_refund(v_t1, v_s_adv, 'advance_payment_refund', 55000, v_p_adv_ref, v_c_f3);
  assert (v_ref_prev->>'advance_discount_clawback_paise')::bigint = 0;
  perform public.approve_payment_refund(v_t1, 'rfd-adv-p2-01', v_s_adv, 'advance_payment_refund', 55000, 'UPI', 'Remainder cancel', v_ref_prev->>'preview_hash', v_p_adv_ref, v_c_f3, 'RFD-UPI-2', 'Approved refund', true);
  assert (select paid_principal_paise = 0 and discount_paise = 0 from public.fee_charges where id = v_c_f3);
  -- Cannot reverse payment once advance refund exists against it!
  begin
    perform public.reverse_payment(v_t1, 'rev-after-rfd', v_p_adv_ref, null, 'other', 'After refund', 'Cancelled', true);
    raise exception 'reversal allowed after refund';
  exception when check_violation then null; end;

  -- (E) Student credit ledger & chronological reversal protection:
  -- Deposit A creates ₹500 excess credit (all 5 months net = v_dues_total + ₹2,850; add ₹500 excess) ->
  -- refund ₹300 -> Deposit B later creates ₹400 credit ->
  -- Reversing Deposit A MUST FAIL because later deposit B cannot fund earlier refund!
  v_prev := public.preview_payment_collection(v_t1, v_s_cred, jsonb_build_array(jsonb_build_object('method', 'Cash', 'amount_paise', v_dues_total + 285000 + 50000)), 'oldest_first', null, false, true);
  assert (v_prev->>'credit_added_paise')::bigint = 50000;
  -- Must require explicit confirmation for excess credit!
  begin
    perform public.collect_payment(v_t1, 'pay-cr-noexc1', v_s_cred, jsonb_build_array(jsonb_build_object('method', 'Cash', 'amount_paise', v_dues_total + 285000 + 50000)), 'oldest_first', null, false, true, v_prev->>'preview_hash', true, false);
    raise exception 'unconfirmed excess credit allowed';
  exception when invalid_parameter_value then null; end;
  v_p_cred_a := (public.collect_payment(v_t1, 'pay-cr-a-0001', v_s_cred, jsonb_build_array(jsonb_build_object('method', 'Cash', 'amount_paise', v_dues_total + 285000 + 50000)), 'oldest_first', null, false, true, v_prev->>'preview_hash', true, true)->>'payment_id')::uuid;

  begin
    perform public.preview_payment_collection(v_t1, v_s_cred, '[]', 'oldest_first', null, true, true);
    raise exception 'empty credit settlement preview';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.preview_payment_refund(v_t1, v_s_cred, 'credit_refund', 1, v_p_adv_ref);
    raise exception 'credit refund linked to unrelated payment';
  exception when invalid_parameter_value then null; end;
  v_ref_prev := public.preview_payment_refund(v_t1, v_s_cred, 'credit_refund', 30000);
  perform public.approve_payment_refund(v_t1, 'rfd-cr-300-01', v_s_cred, 'credit_refund', 30000, 'Cash', 'Excess return', v_ref_prev->>'preview_hash', null, null, null, 'Credit refund', true);
  assert (public.get_student_account_summary(v_t1, v_s_cred)->>'credit_balance_paise')::bigint = 20000;

  -- Over-refund above ₹200 blocked!
  begin
    perform public.preview_payment_refund(v_t1, v_s_cred, 'credit_refund', 25000);
    raise exception 'over-refund allowed';
  exception when check_violation then null; end;

  -- Later deposit B adds ₹400 credit -> total ₹600.
  v_prev := public.preview_payment_collection(v_t1, v_s_cred, '[{"method":"UPI","amount_paise":40000}]'::jsonb, 'oldest_first', null, false, true);
  v_p_cred_b := (public.collect_payment(v_t1, 'pay-cr-b-0001', v_s_cred, '[{"method":"UPI","amount_paise":40000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true, true)->>'payment_id')::uuid;
  assert (public.get_student_account_summary(v_t1, v_s_cred)->>'credit_balance_paise')::bigint = 60000;

  -- Chronological guard MUST block reversing Deposit A!
  begin
    perform public.reverse_payment(v_t1, 'rev-cr-a-blk1', v_p_cred_a, null, 'wrong_amount', 'Try early reverse', 'Cancelled', true);
    raise exception 'chronological credit shortfall bypassed';
  exception when check_violation then null; end;

  -- (F) WhatsApp sharing & pending reminder contracts:
  -- v_s_settled has dues -> settle current/prev first (exclude future) -> has_pending_dues = false!
  v_prev := public.preview_payment_collection(v_t1, v_s_settled, jsonb_build_array(jsonb_build_object('method', 'Cash', 'amount_paise', v_dues_total)), 'oldest_first', null, false, false);
  v_pay := public.collect_payment(v_t1, 'pay-setl-0001', v_s_settled, jsonb_build_array(jsonb_build_object('method', 'Cash', 'amount_paise', v_dues_total)), 'oldest_first', null, false, false, v_prev->>'preview_hash', true);
  v_rem := public.get_pending_reminder_payload(v_t1, v_s_settled);
  assert (v_rem->>'has_pending_dues')::boolean = false;
  assert (v_rem->>'upcoming_excluded_paise')::bigint = 300000;

  v_share := public.get_receipt_share_payload(v_t1, v_p_adv_ref);
  assert (v_share->>'contact_source') = 'whatsapp_mobile';
  assert (v_share->>'recipient_mobile') = '9922222222';
  assert (v_share->>'requires_review')::boolean = true;
  assert not (v_share ? 'internal_reason');

  -- (G) Statement closing balance matches net_ledger_balance_paise & reconciliation is_balanced = true!
  v_stmt := public.get_student_fee_statement(v_t1, v_s_alloc, date '2025-01-01', v_today + 120, true);
  assert (v_stmt->>'closing_balance_paise')::bigint = (public.get_student_account_summary(v_t1, v_s_alloc)->>'net_ledger_balance_paise')::bigint;

  v_recon := public.get_financial_reconciliation(v_t1);
  assert (v_recon->>'is_balanced')::boolean = true, 'unbalanced: ' || v_recon::text;
  assert (v_recon->>'total_refunds_paise')::bigint = 125000; -- 400 + 550 + 300
end $$;

-- 4. Accountant permissions: collect, read, request correction; DENIED reversal, refund, profile edit, unredacted internal notes!
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000002';
do $$
declare
  v_t1 constant uuid := 'c1111111-1111-1111-1111-111111111111';
  v_p_canc uuid;
  v_p_open uuid;
  v_req jsonb;
  v_snap jsonb;
  v_stmt jsonb;
  v_stu uuid;
begin
  select id into v_p_canc from public.payments where institute_id = v_t1 and status = 'cancelled' limit 1;
  select id into v_p_open from public.payments where institute_id = v_t1 and status = 'completed' limit 1;
  select student_id into v_stu from public.payments where id = v_p_open;

  -- Cancelled receipt internal reason MUST be NULL for Accountant!
  v_snap := public.get_receipt_snapshot(v_t1, v_p_canc);
  assert v_snap->>'cancellation_internal_reason' is null;

  -- Statement MUST be forced redacted for Accountant even if p_redact_internal_notes = false!
  v_stmt := public.get_student_fee_statement(v_t1, v_stu, date '2025-01-01', current_date + 120, false);
  assert (v_stmt->>'redacted')::boolean = true;

  -- Accountant CAN submit a correction request (and duplicate pending request is rejected).
  v_req := public.request_payment_correction(v_t1, 'acct-cor-0001', v_p_open, 'Entered wrong note');
  assert (v_req->>'status') = 'pending';
  begin
    perform public.request_payment_correction(v_t1, 'acct-cor-0002', v_p_open, 'Duplicate req');
    raise exception 'duplicate pending correction allowed';
  exception when unique_violation then null; end;

  assert not has_column_privilege('public.payments','reversal_reason','select');
  assert not has_column_privilege('public.payments','note','select');
  assert not exists (select from public.payment_refunds);
  assert not exists (select from public.payment_correction_requests);
  assert not exists (select from public.fee_waivers);
  assert not exists (select from public.late_fee_waivers);
  begin
    perform public.collect_payment(v_t1, 'pay-alloc-001', v_stu, '[]', 'oldest_first', null, false, true, 'ignored', true);
    raise exception 'cross-actor replay';
  exception when insufficient_privilege then null; end;
  -- Accountant DENIED reversal, correction resolution, refund preview/approval & receipt profile edit!
  begin perform public.reverse_payment(v_t1, 'acct-rev-0001', v_p_open, null, 'other', 'Try', 'Cancelled', true); raise exception 'acct reversed'; exception when insufficient_privilege then null; end;
  begin perform public.resolve_payment_correction(v_t1, 'acct-res-0001', (v_req->>'request_id')::uuid, 1, 'reject', 'Try', 'Cancelled', false); raise exception 'acct resolved'; exception when insufficient_privilege then null; end;
  begin perform public.preview_payment_refund(v_t1, v_stu, 'credit_refund', 100); raise exception 'acct refund preview'; exception when insufficient_privilege then null; end;
  begin perform public.upsert_institute_receipt_profile(v_t1, 'acct-rp-00001', 2, 'Hack'); raise exception 'acct profile edit'; exception when insufficient_privilege then null; end;
end $$;

-- Admin rejects the Accountant's correction request cleanly.
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000001';
do $$
declare
  v_t1 constant uuid := 'c1111111-1111-1111-1111-111111111111';
  v_rid uuid;
begin
  select id into v_rid from public.payment_correction_requests where institute_id = v_t1 and status = 'pending' limit 1;
  perform public.resolve_payment_correction(v_t1, 'adm-rej-00001', v_rid, 1, 'reject', 'Receipt is accurate', 'Cancelled', false);
  assert (select status = 'rejected' from public.payment_correction_requests where id = v_rid);
end $$;

-- 5. Suspended member, cross-tenant P2 Admin, and expired P3 Admin checks.
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000003';
do $$
begin
  assert (public.get_financial_reconciliation('c1111111-1111-1111-1111-111111111111')) is null;
  assert (select count(*) = 0 from public.payments);
end $$;

set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000004';
do $$
declare
  v_p1_pay uuid;
begin
  assert (select count(*) = 0 from public.payments where institute_id = 'c1111111-1111-1111-1111-111111111111');
  assert (public.get_financial_reconciliation('c1111111-1111-1111-1111-111111111111')) is null;
  select id into v_p1_pay from public.payments limit 1;
  assert v_p1_pay is null;
end $$;

set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000005';
do $$
begin
  assert (public.get_financial_reconciliation('c3333333-3333-3333-3333-333333333333')) is not null;
  begin
    perform public.upsert_institute_receipt_profile('c3333333-3333-3333-3333-333333333333', 'exp-rp-000001', null, 'Expired');
    raise exception 'expired write allowed';
  exception when insufficient_privilege then null; end;
end $$;

-- 6. Immutability triggers block updates & deletes directly.
reset role;
do $$
declare
  v_pid uuid;
begin
  select id into v_pid from public.payments where institute_id = 'c1111111-1111-1111-1111-111111111111' limit 1;
  begin delete from public.payments where id = v_pid; raise exception 'delete payment allowed'; exception when insufficient_privilege then null; end;
  begin update public.payments set total_received_paise = 1 where id = v_pid; raise exception 'mutate payment allowed'; exception when check_violation then null; end;
  begin delete from public.receipt_snapshots; raise exception 'delete snapshot allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.student_credit_ledger; raise exception 'delete credit allowed'; exception when insufficient_privilege then null; end;
end $$;

-- 7. Independent Financial Correctness Regression Suite (isolated tenant P4):
--    - Source payment refund cap (Payment A ₹300 + Payment B ₹700 on ₹1,000 charge)
--    - Historical advance discount policy snapshot (5% -> 10% -> disabled 0%)
--    - Mixed cash+credit, credit-only settlement, split partial refund & reconciliation
--    - Cancelled receipt & WhatsApp safety (no confidential notes, latest contact)
insert into auth.users (id, email) values ('c0000000-0000-0000-0000-000000000041', 'p4-admin@example.com');
insert into public.profiles (id, display_name) values ('c0000000-0000-0000-0000-000000000041', 'P4 Admin');
insert into public.institutes (id, name) values ('c4444444-4444-4444-4444-444444444444', 'PayTest Review Academy');
insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at)
  values ('c4444444-4444-4444-4444-444444444444', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2028-01-01T00:00:00Z');
insert into public.institute_memberships (institute_id, user_id, role, status)
  values ('c4444444-4444-4444-4444-444444444444', 'c0000000-0000-0000-0000-000000000041', 'admin', 'active');

set local role authenticated;
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000041';
do $$
declare
  v_t4 constant uuid := 'c4444444-4444-4444-4444-444444444444';
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_f1 text := to_char((date_trunc('month', v_today) + interval '1 month')::date, 'YYYY-MM');
  v_f2 text := to_char((date_trunc('month', v_today) + interval '2 months')::date, 'YYYY-MM');
  v_f3 text := to_char((date_trunc('month', v_today) + interval '3 months')::date, 'YYYY-MM');
  v_f4 text := to_char((date_trunc('month', v_today) + interval '4 months')::date, 'YYYY-MM');
  v_ses uuid; v_cls uuid; v_bat uuid;
  v_s_cap uuid; v_s_pol uuid; v_s_pol_rev uuid; v_s_mix uuid; v_s_split uuid; v_s_race uuid;
  v_c_cap uuid; v_c_m3 uuid; v_c_m4 uuid; v_c_mix uuid; v_c_mix_exam uuid; v_c_split uuid; v_c_race uuid;
  v_p_a uuid; v_p_b uuid; v_p_pol uuid; v_p_pol_rev uuid; v_p_split uuid; v_p_race_a uuid; v_p_race_b uuid;
  v_prev jsonb; v_rprev jsonb; v_share jsonb; v_rem jsonb; v_recon jsonb; v_snap_before jsonb;
  v_bs_ver bigint;
begin
  v_ses := (public.create_session(v_t4, 'P4 Ongoing', 'ongoing')).id;
  v_cls := (public.create_class(v_t4, v_ses, 'P4 Class', null, 100000, false, null)).id;
  v_bat := (public.create_batch(v_t4, v_ses, v_cls, 'P4 Batch', true, null, null, null, null, 100000)).id;

  v_s_cap := (public.admit_student(v_t4, 'p4-s-cap-0001', v_bat, 'Cap Student', 'Parent Cap', '9840000001', date '2026-01-01')->'student'->>'id')::uuid;
  v_s_pol := (public.admit_student(v_t4, 'p4-s-pol-0001', v_bat, 'Policy Student', 'Parent Pol', '9840000002', date '2026-01-01')->'student'->>'id')::uuid;
  v_s_pol_rev := (public.admit_student(v_t4, 'p4-s-polr-001', v_bat, 'PolicyRev Student', 'Parent PolR', '9840000003', date '2026-01-01')->'student'->>'id')::uuid;
  v_s_mix := (public.admit_student(v_t4, 'p4-s-mix-0001', v_bat, 'Mix Student', 'Parent Mix', '9840000004', date '2026-01-01')->'student'->>'id')::uuid;
  v_s_split := (public.admit_student(v_t4, 'p4-s-spl-0001', v_bat, 'Split Student', 'Parent Spl', '9840000005', date '2026-01-01')->'student'->>'id')::uuid;
  v_s_race := (public.admit_student(v_t4, 'p4-s-rac-0001', v_bat, 'RaceCap Student', 'Parent Rac', '9840000006', date '2026-01-01')->'student'->>'id')::uuid;

  -- (1) Source payment refund cap: ₹1,000 future charge paid by A (₹300) and B (₹700).
  v_c_cap := (public.create_one_time_charge(v_t4, 'p4-cap-chg-01', v_s_cap, 'exam', 'one_time', v_f1, 'Future Exam Cap', 100000)->>'charge_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_cap, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_cap, 'amount_paise', 30000)));
  v_p_a := (public.collect_payment(v_t4, 'p4-pay-a-0001', v_s_cap, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_cap, 'amount_paise', 30000)), false, true, v_prev->>'preview_hash', true, false, false, 'Confidential internal note XYZ')->>'payment_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_cap, '[{"method":"UPI","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_cap, 'amount_paise', 70000)));
  v_p_b := (public.collect_payment(v_t4, 'p4-pay-b-0001', v_s_cap, '[{"method":"UPI","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_cap, 'amount_paise', 70000)), false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;

  -- Must REJECT refund > Payment A's ₹300 even though total charge paid is ₹1,000!
  begin
    perform public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 50000, v_p_a, v_c_cap);
    raise exception 'refund exceeded Payment A allocation';
  exception when check_violation then null; end;

  -- Repeated partial refunds against Payment A: ₹200 then ₹100 (₹150 rejected in between!).
  v_rprev := public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 20000, v_p_a, v_c_cap);
  assert (v_rprev->>'max_refundable_paise')::bigint = 30000;
  perform public.approve_payment_refund(v_t4, 'p4-rfd-a1-001', v_s_cap, 'advance_payment_refund', 20000, 'Cash', 'Partial A1', v_rprev->>'preview_hash', v_p_a, v_c_cap, null, 'Approved refund', true);
  begin
    perform public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 15000, v_p_a, v_c_cap);
    raise exception 'second refund exceeded remaining Payment A allocation';
  exception when check_violation then null; end;
  v_rprev := public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 10000, v_p_a, v_c_cap);
  assert (v_rprev->>'max_refundable_paise')::bigint = 10000;
  perform public.approve_payment_refund(v_t4, 'p4-rfd-a2-001', v_s_cap, 'advance_payment_refund', 10000, 'Cash', 'Partial A2', v_rprev->>'preview_hash', v_p_a, v_c_cap, null, 'Approved refund', true);
  -- Payment A exhausted (0 left); Payment B still has full ₹700 refundable!
  begin
    perform public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 100, v_p_a, v_c_cap);
    raise exception 'exhausted Payment A refunded again';
  exception when check_violation then null; end;
  v_rprev := public.preview_payment_refund(v_t4, v_s_cap, 'advance_payment_refund', 70000, v_p_b, v_c_cap);
  assert (v_rprev->>'max_refundable_paise')::bigint = 70000;
  perform public.approve_payment_refund(v_t4, 'p4-rfd-b1-001', v_s_cap, 'advance_payment_refund', 70000, 'UPI', 'Full B', v_rprev->>'preview_hash', v_p_b, v_c_cap, null, 'Approved refund', true);
  assert (select paid_principal_paise = 0 from public.fee_charges where id = v_c_cap);

  -- (2) Historical advance discount policy snapshot:
  --     Pay 4 future months under 5% (min_months=3, bps=500 -> ₹200 total, ₹50/mo).
  perform public.upsert_billing_settings(v_t4, 'p4-bs-5pct-01', null, 'manual', 'calendar_month', 'full', 0, 10, 3, 500);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-g1-000001', v_f1, 'student', v_s_pol, public.preview_monthly_fee_generation(v_t4, v_f1, 'student', v_s_pol, null, 10)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-g2-000001', v_f2, 'student', v_s_pol, public.preview_monthly_fee_generation(v_t4, v_f2, 'student', v_s_pol, null, 10)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-g3-000001', v_f3, 'student', v_s_pol, public.preview_monthly_fee_generation(v_t4, v_f3, 'student', v_s_pol, null, 10)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-g4-000001', v_f4, 'student', v_s_pol, public.preview_monthly_fee_generation(v_t4, v_f4, 'student', v_s_pol, null, 10)->>'preview_hash', 'manual', true);
  select id into v_c_m3 from public.fee_charges where student_id = v_s_pol and period_month = v_f3;
  select id into v_c_m4 from public.fee_charges where student_id = v_s_pol and period_month = v_f4;

  v_prev := public.preview_payment_collection(v_t4, v_s_pol, '[{"method":"Bank Transfer","amount_paise":380000}]'::jsonb, 'oldest_first', null, false, true);
  assert (v_prev->>'advance_discount_paise')::bigint = 20000;
  v_p_pol := (public.collect_payment(v_t4, 'p4-pay-pol-01', v_s_pol, '[{"method":"Bank Transfer","amount_paise":380000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;

  -- Also collect a 3-month advance payment under 5% for later reversal after policy disabled.
  perform public.execute_monthly_fee_generation(v_t4, 'p4-gr1-00001', v_f1, 'student', v_s_pol_rev, public.preview_monthly_fee_generation(v_t4, v_f1, 'student', v_s_pol_rev, null, 10)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-gr2-00001', v_f2, 'student', v_s_pol_rev, public.preview_monthly_fee_generation(v_t4, v_f2, 'student', v_s_pol_rev, null, 10)->>'preview_hash', 'manual', true);
  perform public.execute_monthly_fee_generation(v_t4, 'p4-gr3-00001', v_f3, 'student', v_s_pol_rev, public.preview_monthly_fee_generation(v_t4, v_f3, 'student', v_s_pol_rev, null, 10)->>'preview_hash', 'manual', true);
  v_prev := public.preview_payment_collection(v_t4, v_s_pol_rev, '[{"method":"UPI","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true);
  v_p_pol_rev := (public.collect_payment(v_t4, 'p4-pay-polr1', v_s_pol_rev, '[{"method":"UPI","amount_paise":285000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;

  -- Change live policy to 10% (min_months=3, bps=1000) -> refund M4 MUST STILL use historical 5%!
  select version into v_bs_ver from public.institute_billing_settings where institute_id = v_t4;
  perform public.upsert_billing_settings(v_t4, 'p4-bs-10pct1', v_bs_ver, 'manual', 'calendar_month', 'full', 0, 10, 3, 1000);
  v_rprev := public.preview_payment_refund(v_t4, v_s_pol, 'advance_payment_refund', 95000, v_p_pol, v_c_m4);
  assert (v_rprev->>'recalculated_advance_discount_paise')::bigint = 15000;
  assert (v_rprev->>'advance_discount_clawback_paise')::bigint = 5000;
  assert (v_rprev->>'reopened_other_charges_paise')::bigint = 0;
  perform public.approve_payment_refund(v_t4, 'p4-rfd-m4-01', v_s_pol, 'advance_payment_refund', 95000, 'Bank Transfer', 'Drop M4', v_rprev->>'preview_hash', v_p_pol, v_c_m4, null, 'Approved refund', true);

  -- Re-paying M4 separately must not keep the original receipt eligible after M3 is refunded.
  v_prev := public.preview_payment_collection(v_t4, v_s_pol, '[{"method":"Cash","amount_paise":100000}]');
  perform public.collect_payment(v_t4, 'p4-repay-m4', v_s_pol, '[{"method":"Cash","amount_paise":100000}]',
    'oldest_first', null, false, true, v_prev->>'preview_hash', true);
  -- Disable live advance discount policy completely (0%) -> refund M3 STILL follows historical 5% (3->2 claws back ₹150)!
  select version into v_bs_ver from public.institute_billing_settings where institute_id = v_t4;
  perform public.upsert_billing_settings(v_t4, 'p4-bs-0pct01', v_bs_ver, 'manual', 'calendar_month', 'full', 0, 10, 0, 0);
  v_rprev := public.preview_payment_refund(v_t4, v_s_pol, 'advance_payment_refund', 95000, v_p_pol, v_c_m3);
  assert (v_rprev->>'current_advance_discount_paise')::bigint = 15000;
  assert (v_rprev->>'recalculated_advance_discount_paise')::bigint = 0;
  assert (v_rprev->>'advance_discount_clawback_paise')::bigint = 15000;
  perform public.approve_payment_refund(v_t4, 'p4-rfd-m3-01', v_s_pol, 'advance_payment_refund', 95000, 'Bank Transfer', 'Drop M3', v_rprev->>'preview_hash', v_p_pol, v_c_m3, null, 'Approved refund', true);

  -- Reversing the 3-month 5% payment after policy disabled restores full ₹3,000 due!
  perform public.reverse_payment(v_t4, 'p4-rev-polr1', v_p_pol_rev, 1, 'wrong_amount', 'Confidential internal audit remark', 'Receipt cancelled by institute', true);
  assert (public.get_student_account_summary(v_t4, v_s_pol_rev)->>'future_charges_paise')::bigint = 300000;

  -- (3) Mixed cash + credit, credit-only settlement, and split payment partial refund:
  -- Deposit ₹300 excess credit -> charge ₹1,000 -> pay ₹700 Cash + ₹300 credit -> charge ₹500 -> deposit ₹500 credit -> credit-only settle!
  v_prev := public.preview_payment_collection(v_t4, v_s_mix, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'oldest_first', null, false, true);
  perform public.collect_payment(v_t4, 'p4-mix-dep1', v_s_mix, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true, true);
  v_c_mix := (public.create_one_time_charge(v_t4, 'p4-mix-c1-01', v_s_mix, 'exam', 'one_time', v_f1, 'Mix Exam 1', 100000)->>'charge_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_mix, '[{"method":"Cash","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_mix, 'amount_paise', 100000)), true, true);
  assert (v_prev->>'credit_used_paise')::bigint = 30000;
  perform public.collect_payment(v_t4, 'p4-mix-pay1', v_s_mix, '[{"method":"Cash","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_mix, 'amount_paise', 100000)), true, true, v_prev->>'preview_hash', true);
  assert (select paid_principal_paise = 100000 from public.fee_charges where id = v_c_mix);

  v_prev := public.preview_payment_collection(v_t4, v_s_mix, '[{"method":"UPI","amount_paise":50000}]'::jsonb, 'oldest_first', null, false, true);
  perform public.collect_payment(v_t4, 'p4-mix-dep2', v_s_mix, '[{"method":"UPI","amount_paise":50000}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true, true);
  v_c_mix_exam := (public.create_one_time_charge(v_t4, 'p4-mix-c2-01', v_s_mix, 'sports_kit', 'one_time', v_f1, 'Kit Credit Only', 50000)->>'charge_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_mix, '[]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_mix_exam, 'amount_paise', 50000)), true, true);
  assert (v_prev->>'fresh_received_paise')::bigint = 0 and (v_prev->>'credit_used_paise')::bigint = 50000;
  perform public.collect_payment(v_t4, 'p4-mix-cr1', v_s_mix, '[]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_mix_exam, 'amount_paise', 50000)), true, true, v_prev->>'preview_hash', true);
  assert (select paid_principal_paise = 50000 from public.fee_charges where id = v_c_mix_exam);

  -- Split payment (₹400 Cash + ₹600 UPI) + partial refund ₹250
  v_c_split := (public.create_one_time_charge(v_t4, 'p4-spl-c1-01', v_s_split, 'exam', 'one_time', v_f1, 'Split Exam', 100000)->>'charge_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_split, '[{"method":"Cash","amount_paise":40000},{"method":"UPI","amount_paise":60000,"reference":"SPL-1"}]'::jsonb, 'oldest_first', null, false, true);
  v_p_split := (public.collect_payment(v_t4, 'p4-spl-pay1', v_s_split, '[{"method":"Cash","amount_paise":40000},{"method":"UPI","amount_paise":60000,"reference":"SPL-1"}]'::jsonb, 'oldest_first', null, false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  v_rprev := public.preview_payment_refund(v_t4, v_s_split, 'advance_payment_refund', 25000, v_p_split, v_c_split);
  perform public.approve_payment_refund(v_t4, 'p4-spl-rfd1', v_s_split, 'advance_payment_refund', 25000, 'UPI', 'Partial split refund', v_rprev->>'preview_hash', v_p_split, v_c_split, null, 'Approved refund', true);

  -- (4) WhatsApp & cancelled receipt safety:
  v_snap_before := (public.get_receipt_snapshot(v_t4, v_p_pol_rev))->'snapshot';
  perform public.update_student_profile(v_t4, 'p4-upd-wa-01', v_s_pol_rev, 1, 'PolicyRev Student', 'Parent PolR', '9840000003', date '2026-01-01', p_whatsapp_same=>false, p_whatsapp_mobile=>'9955556666');
  v_share := public.get_receipt_share_payload(v_t4, v_p_pol_rev);
  assert (v_share->>'share_kind') = 'cancelled_receipt_notice';
  assert (v_share->>'can_share_as_payment_receipt')::boolean = false;
  assert (v_share->>'amount_received_paise')::bigint = 0;
  assert (v_share->>'original_amount_paise')::bigint = 285000;
  assert (v_share->>'recipient_mobile') = '9955556666';
  assert (v_share->>'has_contact')::boolean = true;
  assert v_share::text not ilike '%Confidential internal audit remark%';
  assert (public.get_receipt_snapshot(v_t4, v_p_pol_rev))->'snapshot' = v_snap_before;

  v_share := public.get_receipt_share_payload(v_t4, v_p_a);
  assert (v_share->>'share_kind') = 'payment_receipt';
  assert (v_share->>'can_share_as_payment_receipt')::boolean = true;
  assert v_share::text not ilike '%Confidential internal note XYZ%';

  v_rem := public.get_pending_reminder_payload(v_t4, v_s_mix);
  assert (v_rem->>'has_pending_dues')::boolean = false;
  assert (v_rem->>'can_send_reminder')::boolean = false;

  -- Setup fixture for concurrent source refund cap & refund-vs-reversal races on P4.
  v_c_race := (public.create_one_time_charge(v_t4, 'p4-rac-c1-01', v_s_race, 'exam', 'one_time', v_f1, 'Race Cap Exam', 100000)->>'charge_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_race, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_race, 'amount_paise', 30000)));
  v_p_race_a := (public.collect_payment(v_t4, 'p4-rac-pa-01', v_s_race, '[{"method":"Cash","amount_paise":30000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_race, 'amount_paise', 30000)), false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;
  v_prev := public.preview_payment_collection(v_t4, v_s_race, '[{"method":"UPI","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_race, 'amount_paise', 70000)));
  v_p_race_b := (public.collect_payment(v_t4, 'p4-rac-pb-01', v_s_race, '[{"method":"UPI","amount_paise":70000}]'::jsonb, 'manual', jsonb_build_array(jsonb_build_object('charge_id', v_c_race, 'amount_paise', 70000)), false, true, v_prev->>'preview_hash', true)->>'payment_id')::uuid;

  -- Verify complete ledger reconciliation on P4!
  v_recon := public.get_financial_reconciliation(v_t4);
  assert (v_recon->>'is_balanced')::boolean = true, 'P4 unbalanced: ' || v_recon::text;
end $$;

reset role;
-- Verify advance_discount_policy_snapshot is strictly immutable on public.payments.
do $$
declare
  v_pid uuid;
begin
  select id into v_pid from public.payments where institute_id = 'c4444444-4444-4444-4444-444444444444' and advance_discount_paise > 0 limit 1;
  begin
    update public.payments set advance_discount_policy_snapshot = '{"bps":9999}'::jsonb where id = v_pid;
    raise exception 'mutated advance_discount_policy_snapshot';
  exception when check_violation then null; end;
end $$;

-- Fail at the final idempotency insert, after every financial write.
savepoint audit_fixture;
create function pg_temp.fail_after_receipt() returns trigger language plpgsql as $$
begin
  raise exception 'forced payment rollback' using errcode = 'P1901';
end $$;
create trigger fail_payment after insert on fee_private.financial_idempotency_requests
  for each row when (new.request_key = 'audit-rollback') execute function pg_temp.fail_after_receipt();

create function pg_temp.payment_state() returns jsonb language sql as $$
  select jsonb_build_array(
    (select count(*) from public.payments), (select count(*) from public.payment_splits),
    (select count(*) from public.payment_allocations), (select count(*) from public.receipt_snapshots),
    (select count(*) from public.student_credit_ledger), (select count(*) from public.financial_audit_logs),
    (select count(*) from fee_private.financial_idempotency_requests),
    (select sum(last_number) from fee_private.receipt_numbers),
    (select jsonb_agg(to_jsonb(c) order by id) from public.fee_charges c))
$$;
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000001';
do $$
declare
  t constant uuid := 'c1111111-1111-1111-1111-111111111111';
  stu uuid := (select id from public.students where institute_id=t and name='Late Student');
  splits jsonb := '[{"method":"Cash","amount_paise":999999}]';
  state_before jsonb := pg_temp.payment_state();
  h text := public.preview_payment_collection(t,stu,splits)->>'preview_hash';
begin
  begin
    perform public.collect_payment(t,'audit-rollback',stu,splits,'oldest_first',null,false,true,h,true,true);
    raise exception 'payment failure was not injected';
  exception when sqlstate 'P1901' then null; end;
  assert pg_temp.payment_state() = state_before;
end $$;
rollback to audit_fixture;

-- A separate charge affects receipt totals even when the selected line stays identical.
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000001';
set local role authenticated;
do $$
declare
  t constant uuid := 'c1111111-1111-1111-1111-111111111111';
  stu uuid := (select id from public.students where institute_id=t and name='Late Student');
  splits jsonb := '[{"method":"Cash","amount_paise":13}]';
  h text := public.preview_payment_collection(t,stu,splits)->>'preview_hash';
  pid uuid;
  rid uuid;
begin
  perform public.create_one_time_charge(t,'audit-extra',stu,'exam','one_time',to_char(current_date,'YYYY-MM'),'Audit Exam',101);
  begin
    perform public.collect_payment(t,'audit-stale',stu,splits,'oldest_first',null,false,true,h,true);
    raise exception 'stale receipt totals accepted';
  exception when serialization_failure then null; end;
  h := public.preview_payment_collection(t,stu,splits)->>'preview_hash';
  pid := (public.collect_payment(t,'audit-payment',stu,splits,'oldest_first',null,false,true,h,true)->>'payment_id')::uuid;
  rid := (public.request_payment_correction(t,'audit-request',pid,'Wrong amount')->>'request_id')::uuid;
  perform public.resolve_payment_correction(t,'audit-approve',rid,1,'approve_reverse','Wrong amount','Cancelled',true);
  assert exists (select from public.financial_audit_logs where record_id=rid and operation='APPROVE_REVERSE');
  assert public.get_receipt_snapshot(t,pid)->>'status' = 'cancelled';
end $$;
reset role;
do $$
begin
  begin
    update public.payments set reversal_reason='changed' where status='cancelled';
    raise exception 'cancellation facts changed';
  exception when check_violation then null; end;
end $$;
alter table public.payments disable trigger payments_immutable;
update public.payments set paid_on=date '2024-03-31', reversed_at=timestamptz '2024-03-31 18:30:00+00'
where total_received_paise=13 and institute_id='c1111111-1111-1111-1111-111111111111';
alter table public.payments enable trigger payments_immutable;
do $$
declare
  t constant uuid := 'c1111111-1111-1111-1111-111111111111';
  march jsonb := public.get_financial_reconciliation(t,'2024-03-01','2024-03-31');
  april jsonb := public.get_financial_reconciliation(t,'2024-04-01','2024-04-30');
begin
  assert (march->>'event_gross_paise')::bigint=13 and (march->>'effective_net_collection_paise')::bigint=13;
  assert (april->>'reversals_paise')::bigint=13 and (april->>'effective_net_collection_paise')::bigint=-13;
end $$;
alter table public.payment_splits disable trigger payment_splits_append_only;
update public.payment_splits set amount_paise=14 where amount_paise=13;
do $$
begin
  assert not (public.get_financial_reconciliation('c1111111-1111-1111-1111-111111111111')->>'is_balanced')::boolean;
end $$;
rollback to audit_fixture;

-- 5% of 10 + 10 + 5 paise rounds once to 1. The last line has zero
-- incremental discount but needs the paise saved on the first line.
set local request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000001';
do $$
declare
  t constant uuid := 'c1111111-1111-1111-1111-111111111111';
  stu uuid := (select id from public.students where institute_id=t and name='Credit Student');
  plan jsonb;
  other_origin bigint;
  s record;
begin
  select id into strict other_origin from public.student_credit_ledger
    where institute_id='c4444444-4444-4444-4444-444444444444' limit 1;
  begin
    insert into public.student_credit_ledger(institute_id,student_id,movement_type,amount_paise,
      signed_delta_paise,origin_credit_entry_id,occurred_on,actor_id)
      values(t,stu,'created',1,1,other_origin,current_date,auth.uid());
    raise exception 'cross-tenant credit origin accepted';
  exception when foreign_key_violation then null; end;
  insert into public.fee_charges(institute_id,student_id,session_id,class_id,batch_id,category_code,
    charge_kind,period_month,description,due_date,original_paise,fee_source)
  select t,stu,c.session_id,c.class_id,c.batch_id,'tuition','recurring_tuition',to_char(d,'YYYY-MM'),
    'Paise tuition',d::date,amt,'class_default'
  from (select * from public.fee_charges where institute_id=t and student_id=stu limit 1) c
  cross join (values (4,10),(5,10),(6,5)) m(months,amt)
  cross join lateral (select date_trunc('month',current_date)+make_interval(months=>m.months) as d) dates;
  plan := public.preview_payment_collection(t,stu,'[{"method":"Cash","amount_paise":24}]');
  assert (plan->>'advance_discount_paise')::bigint=1;
  assert (plan->>'credit_added_paise')::bigint=0;
  assert (plan->'allocations'->2->>'amount_paise')::bigint=5;
  for s in select id from public.students where institute_id=t loop
    assert (public.get_student_fee_statement(t,s.id,date '2000-01-01',current_date+365)->>'closing_balance_paise')::bigint
      = (public.get_student_account_summary(t,s.id)->>'net_ledger_balance_paise')::bigint;
  end loop;
end $$;
rollback to audit_fixture;
