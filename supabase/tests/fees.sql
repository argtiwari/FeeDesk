-- Phase 06B.1 automated database tests:
-- Financial schema, permissions, priority rules, calendar math, mid-month transfers,
-- concessions, waivers, late fees, idempotency, stale previews, and >1,000-student performance.

-- Verify approved subscription catalog limits (Free 49, Starter 250, Growth 750).
do $$
begin
  assert (select student_limit = 49 from public.subscription_plans where code = 'free');
  assert (select student_limit = 250 from public.subscription_plans where code = 'starter');
  assert (select student_limit = 750 from public.subscription_plans where code = 'growth');
end $$;

-- Verify pure integer-paise math helpers directly (leap year, pro-rata, FY, late fee).
do $$
begin
  assert fee_private.round_half_up_div(5, 2) = 3;
  assert fee_private.round_half_up_div(4, 2) = 2;
  assert fee_private.round_half_up_div(0, 31) = 0;
  assert fee_private.days_in_month(2024, 2) = 29;
  assert fee_private.days_in_month(2026, 2) = 28;
  assert fee_private.days_in_month(2026, 4) = 30;
  assert fee_private.days_in_month(2026, 12) = 31;
  assert fee_private.indian_financial_year(date '2026-04-01') = '2026-27';
  assert fee_private.indian_financial_year(date '2027-03-31') = '2026-27';
  assert fee_private.indian_financial_year(date '2027-04-01') = '2027-28';
  assert fee_private.billing_due_date('2026-02', 31) = date '2026-02-28';
  assert fee_private.billing_due_date('2024-02', 31) = date '2024-02-29';
  assert fee_private.calc_concession_paise(100000, 'percent', 1250) = 12500;
  assert fee_private.calc_concession_paise(100000, 'fixed', 250000) = 100000;
  assert fee_private.calc_concession_paise(100000, 'full_scholarship', 0) = 100000;
  -- Late fee: off -> 0; within grace -> 0; daily capped; fully waived -> 0; partial disabled -> 0
  assert fee_private.calc_late_fee_paise(100000, 0, 0, 0, date '2026-12-10', date '2026-12-20', false, 0, 'daily', 1000, 5000, true) = 0;
  assert fee_private.calc_late_fee_paise(100000, 0, 0, 0, date '2026-12-10', date '2026-12-13', true, 3, 'daily', 1000, 5000, true) = 0;
  assert fee_private.calc_late_fee_paise(100000, 0, 0, 0, date '2026-12-10', date '2026-12-25', true, 3, 'daily', 1000, 5000, true) = 5000;
  assert fee_private.calc_late_fee_paise(100000, 0, 100000, 0, date '2026-12-10', date '2026-12-25', true, 0, 'fixed', 5000, 0, true) = 0;
  assert fee_private.calc_late_fee_paise(100000, 0, 0, 50000, date '2026-12-10', date '2026-12-25', true, 0, 'fixed', 5000, 0, false) = 0;
end $$;

-- Dedicated fresh tenants F1 (active Starter) and F2 (active Free) + Accountant + Suspended + Expired.
insert into auth.users (id, email) values
  ('f0000000-0000-0000-0000-000000000001', 'f1-admin@example.com'),
  ('f0000000-0000-0000-0000-000000000002', 'f1-acct@example.com'),
  ('f0000000-0000-0000-0000-000000000003', 'f1-susp@example.com'),
  ('f0000000-0000-0000-0000-000000000004', 'f2-admin@example.com'),
  ('f0000000-0000-0000-0000-000000000005', 'f3-exp@example.com');

insert into public.profiles (id, display_name) values
  ('f0000000-0000-0000-0000-000000000001', 'F1 Admin'),
  ('f0000000-0000-0000-0000-000000000002', 'F1 Accountant'),
  ('f0000000-0000-0000-0000-000000000003', 'F1 Suspended'),
  ('f0000000-0000-0000-0000-000000000004', 'F2 Admin'),
  ('f0000000-0000-0000-0000-000000000005', 'F3 Expired');

insert into public.institutes (id, name) values
  ('f1111111-1111-1111-1111-111111111111', 'FinTest Academy One'),
  ('f2222222-2222-2222-2222-222222222222', 'FinTest Academy Two'),
  ('f3333333-3333-3333-3333-333333333333', 'FinTest Expired Academy');

insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at) values
  ('f1111111-1111-1111-1111-111111111111', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2028-01-01T00:00:00Z'),
  ('f2222222-2222-2222-2222-222222222222', 'free', 'free', 'active', '2025-01-01T00:00:00Z', null),
  ('f3333333-3333-3333-3333-333333333333', 'starter', 'monthly', 'active', '2025-01-01T00:00:00Z', '2025-12-31T00:00:00Z');

insert into public.institute_memberships (institute_id, user_id, role, status) values
  ('f1111111-1111-1111-1111-111111111111', 'f0000000-0000-0000-0000-000000000001', 'admin', 'active'),
  ('f1111111-1111-1111-1111-111111111111', 'f0000000-0000-0000-0000-000000000002', 'accountant', 'active'),
  ('f1111111-1111-1111-1111-111111111111', 'f0000000-0000-0000-0000-000000000003', 'accountant', 'suspended'),
  ('f2222222-2222-2222-2222-222222222222', 'f0000000-0000-0000-0000-000000000004', 'admin', 'active'),
  ('f3333333-3333-3333-3333-333333333333', 'f0000000-0000-0000-0000-000000000005', 'admin', 'active');

-- Anonymous users denied all financial RPCs & tables.
set local role anon;
do $$
begin
  begin perform public.get_fee_configuration('f1111111-1111-1111-1111-111111111111'); raise exception 'anon allowed'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.fee_charges; raise exception 'anon read fee_charges'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Set up hierarchy, fee rules, billing settings, students, transfers, concessions, waivers & late fees as F1 Admin.
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000001';

do $$
declare
  v_t1 constant uuid := 'f1111111-1111-1111-1111-111111111111';
  v_t2 constant uuid := 'f2222222-2222-2222-2222-222222222222';
  v_ses uuid;
  v_cls uuid;
  v_cls_empty uuid;
  v_bat_a uuid;
  v_bat_b uuid;
  v_bat_zero uuid;
  v_bat_missing uuid;
  v_stu_pri uuid;
  v_stu_bat uuid;
  v_stu_cls uuid;
  v_stu_zero uuid;
  v_stu_miss uuid;
  v_stu_free_n uuid;
  v_stu_tr_pre uuid;
  v_stu_tr_post uuid;
  v_stu_sib uuid;
  v_stu_deact uuid;
  v_rule_id uuid;
  v_con_id uuid;
  v_sib_con_id uuid;
  v_prev jsonb;
  v_exec jsonb;
  v_exec_replay jsonb;
  v_charge_id uuid;
  v_late_charge_id uuid;
  v_waiv jsonb;
  v_res jsonb;
begin
  -- Direct DML must be denied even for active Admin.
  begin
    insert into public.fee_categories (institute_id, code, name, frequency) values (v_t1, 'hack', 'Hack', 'monthly');
    raise exception 'direct insert allowed';
  exception when insufficient_privilege then null; end;

  -- Ongoing session + class with default ₹1,000 + batch A (₹1,000 class default) + batch B (₹1,500)
  v_ses := (public.create_session(v_t1, 'Ongoing Fin', 'ongoing')).id;
  v_cls := (public.create_class(v_t1, v_ses, 'Tuition Core', 'Core math', 100000, false, null)).id;
  v_cls_empty := (public.create_class(v_t1, v_ses, 'No Fee Class', 'Missing fee', null, false, null)).id;

  v_bat_a := (public.create_batch(v_t1, v_ses, v_cls, 'Batch A', true, null, null, null, null, null)).id;      -- inherits ₹1,000
  v_bat_b := (public.create_batch(v_t1, v_ses, v_cls, 'Batch B', false, null, null, null, null, 150000)).id;   -- default ₹1,500
  v_bat_zero := (public.create_batch(v_t1, v_ses, v_cls_empty, 'Batch Zero', true, null, null, null, null, 0)).id;       -- explicit ₹0
  v_bat_missing := (public.create_batch(v_t1, v_ses, v_cls_empty, 'Batch Missing', false, null, null, null, null, null)).id; -- NULL missing

  -- Custom category + duplicate normalized name check
  perform public.upsert_fee_category(v_t1, 'cat-lab-00001', 'lab_kit', 'Lab Kit', 'occasional');
  begin
    perform public.upsert_fee_category(v_t1, 'cat-lab-00002', 'lab_kit_2', '  lab   kit ', 'occasional');
    raise exception 'duplicate normalized category allowed';
  exception when unique_violation then null; end;

  -- Billing settings: calendar month, pro-rata, free last 7 days, due day 10
  v_res := public.upsert_billing_settings(v_t1, 'bs-init-00001', null, 'manual', 'calendar_month', 'pro_rata', 7, 10, 3, 500);
  assert (v_res->'settings'->>'version')::bigint = 1;
  -- Stale billing settings rejected with 40001
  begin
    perform public.upsert_billing_settings(v_t1, 'bs-stale-0001', 99, 'manual', 'calendar_month', 'full', 0, 10, 0, 0);
    raise exception 'stale billing settings allowed';
  exception when serialization_failure then null; end;

  -- Admit students with historical dates inside 2026-01 / 2026-12 for deterministic checks.
  -- 1. Priority test: Class ₹1,000, Batch rule ₹800, Student rule ₹700
  v_stu_pri := (public.admit_student(v_t1, 'f-stu-pri-001', v_bat_a, 'Pri Student', 'Parent P', '9800000001', date '2026-01-01')->'student'->>'id')::uuid;
  v_stu_bat := (public.admit_student(v_t1, 'f-stu-bat-001', v_bat_a, 'Bat Student', 'Parent B', '9800000002', date '2026-01-01')->'student'->>'id')::uuid;
  v_stu_cls := (public.admit_student(v_t1, 'f-stu-cls-001', v_bat_b, 'Cls Student', 'Parent C', '9800000003', date '2026-01-01')->'student'->>'id')::uuid;
  v_stu_zero := (public.admit_student(v_t1, 'f-stu-zero-01', v_bat_zero, 'Zero Student', 'Parent Z', '9800000004', date '2026-01-01')->'student'->>'id')::uuid;
  v_stu_miss := (public.admit_student(v_t1, 'f-stu-miss-01', v_bat_missing, 'Miss Student', 'Parent M', '9800000005', date '2026-01-01')->'student'->>'id')::uuid;
  -- Free last 7 days example: joined 2026-12-27 (5 days left <= 7) -> Dec skipped!
  v_stu_free_n := (public.admit_student(v_t1, 'f-stu-fn-0001', v_bat_b, 'FreeN Student', 'Parent F', '9800000006', date '2026-12-27')->'student'->>'id')::uuid;
  -- Mid-month transfer students (Batch A ₹1,000 -> Batch B ₹1,500 on 2026-02-15)
  v_stu_tr_pre := (public.admit_student(v_t1, 'f-stu-tr1-001', v_bat_a, 'Transfer Pre', 'Parent T1', '9800000007', date '2026-01-01')->'student'->>'id')::uuid;
  v_stu_tr_post := (public.admit_student(v_t1, 'f-stu-tr2-001', v_bat_a, 'Transfer Post', 'Parent T2', '9800000008', date '2026-01-01')->'student'->>'id')::uuid;
  -- Sibling sharing mobile with Parent P (suggestion only!)
  v_stu_sib := (public.admit_student(v_t1, 'f-stu-sib-001', v_bat_b, 'Sib Student', 'Parent P', '9800000001', date '2026-01-01')->'student'->>'id')::uuid;
  -- Deactivated & reactivated student
  v_stu_deact := (public.admit_student(v_t1, 'f-stu-dea-001', v_bat_b, 'Deact Student', 'Parent D', '9800000009', date '2026-01-01')->'student'->>'id')::uuid;

  -- Batch A rule ₹800 effective 2026-02-01; Student rule ₹700 effective 2026-02-01.
  v_rule_id := (public.upsert_fee_rule(v_t1, 'rule-bata-800', 'tuition', 'batch', v_bat_a, 80000, date '2026-02-01', 'Promo ₹800')->'rule'->>'id')::uuid;
  perform public.upsert_fee_rule(v_t1, 'rule-pri-700', 'tuition', 'student', v_stu_pri, 70000, date '2026-02-01', 'Agreed ₹700');

  -- Transfer v_stu_tr_post BEFORE generating 2026-02 (mid-month on 2026-02-15)!
  perform public.transfer_student_batch(v_t1, 'tr-post-feb15', v_stu_tr_post, v_bat_b, date '2026-02-15', 'Mid-Feb move', 1);

  -- Preview & generate 2026-02
  v_prev := public.preview_monthly_fee_generation(v_t1, '2026-02', 'institute', null, null, 50);
  assert (v_prev->'summary'->>'missing_config_count')::int = 1;
  assert (v_prev->'summary'->>'skipped_count')::int = 1; -- v_stu_free_n not yet admitted in 2026-02

  -- Manual generation without p_confirm=true must fail!
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-unconf-01', '2026-02', 'institute', null, v_prev->>'preview_hash', 'manual', false);
    raise exception 'unconfirmed manual run allowed';
  exception when invalid_parameter_value then null; end;

  -- Stale preview hash rejected with 40001!
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-stale-001', '2026-02', 'institute', null, 'deadbeefdeadbeef', 'manual', true);
    raise exception 'stale preview allowed';
  exception when serialization_failure then null; end;

  -- Execute 2026-02 cleanly
  v_exec := public.execute_monthly_fee_generation(v_t1, 'gen-202602-01', '2026-02', 'institute', null, v_prev->>'preview_hash', 'manual', true);
  assert (v_exec->>'replayed')::boolean = false;
  assert (v_exec->>'generated_count')::int = 8;

  -- Idempotent replay returns identical summary and replayed=true
  v_exec_replay := public.execute_monthly_fee_generation(v_t1, 'gen-202602-01', '2026-02', 'institute', null, v_prev->>'preview_hash', 'manual', true);
  assert (v_exec_replay->>'replayed')::boolean = true;
  assert (v_exec_replay->>'run_id') = (v_exec->>'run_id');

  -- Conflicting reuse of same request key rejected with 22023
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-202602-01', '2026-03', 'institute', null, v_prev->>'preview_hash', 'manual', true);
    raise exception 'conflicting idempotency key allowed';
  exception when invalid_parameter_value then null; end;

  -- Verify approved fee priority & mid-month transfer BEFORE generation:
  assert (select original_paise = 70000 and fee_source = 'student_rule' from public.fee_charges where student_id = v_stu_pri and period_month = '2026-02');
  assert (select original_paise = 80000 and fee_source = 'batch_rule' from public.fee_charges where student_id = v_stu_bat and period_month = '2026-02');
  assert (select original_paise = 150000 and fee_source = 'batch_default' from public.fee_charges where student_id = v_stu_cls and period_month = '2026-02');
  assert (select original_paise = 0 and fee_source = 'explicit_zero' from public.fee_charges where student_id = v_stu_zero and period_month = '2026-02');
  assert not exists (select 1 from public.fee_charges where student_id = v_stu_miss and period_month = '2026-02');
  -- Transferred mid-Feb (15 Feb) -> Feb retains Batch A (₹800 rule)!
  assert (select batch_id = v_bat_a and original_paise = 80000 from public.fee_charges where student_id = v_stu_tr_post and period_month = '2026-02');

  -- Transfer v_stu_tr_pre AFTER Feb generation -> Feb stays unchanged (₹800)!
  perform public.transfer_student_batch(v_t1, 'tr-pre-feb20', v_stu_tr_pre, v_bat_b, date '2026-02-20', 'Late Feb move', 1);
  assert (select batch_id = v_bat_a and original_paise = 80000 from public.fee_charges where student_id = v_stu_tr_pre and period_month = '2026-02');

  -- Prospectively retire Batch A ₹800 rule on 2026-03-01 -> Feb stays ₹800; March falls back to Class ₹1,000!
  perform public.upsert_fee_rule(v_t1, 'retire-bata-800', 'tuition', 'batch', v_bat_a, 80000, date '2026-03-01', null, v_rule_id, 1);

  -- Overlapping class generation must not duplicate existing Feb charges.
  v_prev := public.preview_monthly_fee_generation(v_t1, '2026-02', 'class', v_cls, null, 50);
  assert (v_prev->'summary'->>'new_count')::int = 0;
  assert (v_prev->'summary'->>'existing_count')::int = 7;

  -- Concessions: sibling suggestion starts pending_approval; overlap blocked on active.
  v_sib_con_id := (public.create_student_concession(v_t1, 'con-sib-0001', v_stu_sib, 'tuition', 'percent', 1000, 'Sibling 10%', 'Shared parent mobile', date '2026-03-01', null, 'sibling_suggestion', false)->>'concession_id')::uuid;
  assert (select status = 'pending_approval' from public.student_concessions where id = v_sib_con_id);
  perform public.set_student_concession_status(v_t1, 'con-sib-app1', v_sib_con_id, 1, 'active');

  begin
    perform public.create_student_concession(v_t1, 'con-sib-ovl1', v_stu_sib, 'tuition', 'fixed', 10000, 'Dup Disc', 'Overlap test', date '2026-03-15', null, 'manual', true);
    raise exception 'overlapping concession allowed';
  exception when check_violation then null; end;

  -- Deactivate v_stu_deact before 2026-03 -> must be skipped in March!
  perform public.deactivate_student(v_t1, 'deact-mar-001', v_stu_deact, date '2026-02-25', 'paused', 'Exam break', 1);

  -- Enable late fee policy from 2026-03-01 (₹10/day, grace 3, cap ₹50).
  perform public.set_late_fee_policy(v_t1, 'lfp-v1-00001', true, 10, 3, 'daily', 1000, 5000, true, date '2026-03-01');

  -- Generate 2026-03: verify transferred students get ₹1,500, retired rule falls back to ₹1,000, sibling gets 10% off (₹1,350), deactivated skipped!
  v_prev := public.preview_monthly_fee_generation(v_t1, '2026-03', 'institute', null, null, 50);
  v_exec := public.execute_monthly_fee_generation(v_t1, 'gen-202603-01', '2026-03', 'institute', null, v_prev->>'preview_hash', 'manual', true);
  assert (select batch_id = v_bat_b and original_paise = 150000 from public.fee_charges where student_id = v_stu_tr_post and period_month = '2026-03');
  assert (select batch_id = v_bat_b and original_paise = 150000 from public.fee_charges where student_id = v_stu_tr_pre and period_month = '2026-03');
  assert (select original_paise = 100000 and fee_source = 'class_default' from public.fee_charges where student_id = v_stu_bat and period_month = '2026-03');
  assert (select original_paise = 150000 and discount_paise = 15000 from public.fee_charges where student_id = v_stu_sib and period_month = '2026-03');
  assert not exists (select 1 from public.fee_charges where student_id = v_stu_deact and period_month = '2026-03');

  -- Reactivate v_stu_deact in 2026-04 -> preserves Feb charge, never bills inactive March (even retroactively)!
  perform public.reactivate_student(v_t1, 'react-apr-001', v_stu_deact, v_bat_b, date '2026-04-01', 'Returned', 2);
  assert exists (select 1 from public.fee_charges where student_id = v_stu_deact and period_month = '2026-02');
  assert not exists (select 1 from public.fee_charges where student_id = v_stu_deact and period_month = '2026-03');
  v_prev := public.preview_monthly_fee_generation(v_t1, '2026-03', 'student', v_stu_deact, null, 50);
  assert (v_prev->'summary'->>'skipped_count')::int = 1;
  assert (v_prev->'items'->0->>'skip_reason') = 'inactive_during_period';

  -- Changing late fee policy in April must NOT alter March's snapshotted policy!
  perform public.set_late_fee_policy(v_t1, 'lfp-v2-00001', true, 10, 0, 'fixed', 50000, 50000, true, date '2026-04-01');
  select id into v_late_charge_id from public.fee_charges where student_id = v_stu_cls and period_month = '2026-03';
  assert ((public.get_fee_charge_late_preview(v_t1, v_late_charge_id, date '2026-03-30'))->>'assessed_late_paise')::bigint = 5000;

  -- Registration fee (₹500) allowed once; duplicate blocked; billing before admission blocked.
  perform public.create_one_time_charge(v_t1, 'reg-freen-001', v_stu_free_n, 'registration', 'registration', '2026-12', 'Joining registration', 50000, date '2026-12-27');
  begin
    perform public.create_one_time_charge(v_t1, 'reg-freen-002', v_stu_free_n, 'registration', 'registration', '2026-12', 'Dup registration', 50000, date '2026-12-27');
    raise exception 'duplicate registration allowed';
  exception when unique_violation then null; end;
  begin
    perform public.create_one_time_charge(v_t1, 'pre-adm-0001', v_stu_free_n, 'exam', 'one_time', '2026-11', 'Pre-adm exam', 10000);
    raise exception 'pre-admission billing allowed';
  exception when check_violation then null; end;

  -- Free last 7 days: 2026-12 skipped for v_stu_free_n (joined 2026-12-27)!
  v_prev := public.preview_monthly_fee_generation(v_t1, '2026-12', 'student', v_stu_free_n, null, 50);
  assert (v_prev->'summary'->>'skipped_count')::int = 1;
  assert (v_prev->'items'->0->>'skip_reason') = 'free_last_n_days';

  -- Full waiver on v_stu_sib March charge -> eliminates net principal AND late fee!
  select id into v_charge_id from public.fee_charges where student_id = v_stu_sib and period_month = '2026-03';
  v_waiv := public.grant_fee_waiver(v_t1, 'waiv-sib-mar1', v_charge_id, 'full', null, 'medical_leave', 'Sensitive hospitalization note', 'Approved waiver');
  assert (v_waiv->>'amount_paise')::bigint = 135000;
  assert ((public.get_fee_charge_late_preview(v_t1, v_charge_id, date '2026-04-30'))->>'assessed_late_paise')::bigint = 0;

  -- Late fee waiver freezes assessed_late_paise from charge snapshot!
  v_res := public.grant_late_fee_waiver(v_t1, 'lf-waiv-0001', v_late_charge_id, 2000, 'Grace exception', 'Late fee waiver');
  assert (v_res->>'assessed_late_paise')::bigint = 5000;
  assert (select assessed_late_paise = 5000 and late_fee_waived_paise = 2000 from public.fee_charges where id = v_late_charge_id);

  -- Append-only & immutability triggers block deletes/updates.
  begin delete from public.fee_charges where id = v_charge_id; raise exception 'delete charge allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.fee_waivers; raise exception 'delete waiver allowed'; exception when insufficient_privilege then null; end;
  begin delete from public.financial_audit_logs; raise exception 'delete audit allowed'; exception when insufficient_privilege then null; end;

  -- Manual execution policy checks on authenticated Admin entrypoint:
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-auto-ban1', '2026-04', 'institute', null, v_prev->>'preview_hash', 'automatic', false);
    raise exception 'authenticated admin bypassed manual mode via automatic';
  exception when insufficient_privilege then null; end;
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-null-mod1', '2026-04', 'institute', null, v_prev->>'preview_hash', null, true);
    raise exception 'null generation mode allowed';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-bad-mod01', '2026-04', 'institute', null, v_prev->>'preview_hash', 'bogus', true);
    raise exception 'invalid generation mode allowed';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.execute_monthly_fee_generation(v_t1, 'gen-null-cnf1', '2026-04', 'institute', null, v_prev->>'preview_hash', 'manual', null);
    raise exception 'null confirmation allowed for manual mode';
  exception when invalid_parameter_value then null; end;

  -- Sensitive medical note must never appear in financial_audit_logs!
  assert not exists (select 1 from public.financial_audit_logs where summary::text ilike '%hospitalization%');
end $$;

-- Verify fee_private.execute_automatic_fee_generation is revoked from anon, authenticated, and service_role.
reset role;
set local role anon;
do $$
begin
  begin
    perform fee_private.execute_automatic_fee_generation('f1111111-1111-1111-1111-111111111111', 'auto-anon-001', '2026-07');
    raise exception 'anon called automatic generation';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000001';
do $$
begin
  begin
    perform fee_private.execute_automatic_fee_generation('f1111111-1111-1111-1111-111111111111', 'auto-auth-001', '2026-07');
    raise exception 'authenticated called automatic generation';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role service_role;
do $$
begin
  begin
    perform fee_private.execute_automatic_fee_generation('f1111111-1111-1111-1111-111111111111', 'auto-svc-0001', '2026-07');
    raise exception 'service_role called automatic generation';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Isolated F2 policy & edge-case checks (keeps F1 state clean for concurrency races):
-- missing/manual automatic rejection, automatic success & replay, billing settings hash invalidation,
-- multiple transfers in one period, mid-month reactivation batch, anniversary month-end clamping,
-- and partial principal waiver + late-fee reconciliation.
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000004';
do $$
declare
  v_t2 constant uuid := 'f2222222-2222-2222-2222-222222222222';
  v_ses uuid;
  v_cls uuid;
  v_ba uuid;
  v_bb uuid;
  v_bc uuid;
  v_stu_mt uuid;
  v_stu_mr uuid;
  v_stu_an uuid;
  v_prev jsonb;
  v_prev_old_hash text;
  v_ch_id uuid;
  v_waiv jsonb;
begin
  v_ses := (public.create_session(v_t2, 'F2 Ongoing', 'ongoing')).id;
  v_cls := (public.create_class(v_t2, v_ses, 'F2 Class', null, 100000, false, null)).id;
  v_ba := (public.create_batch(v_t2, v_ses, v_cls, 'F2 Batch A', true, null, null, null, null, 100000)).id;
  v_bb := (public.create_batch(v_t2, v_ses, v_cls, 'F2 Batch B', false, null, null, null, null, 150000)).id;
  v_bc := (public.create_batch(v_t2, v_ses, v_cls, 'F2 Batch C', false, null, null, null, null, 200000)).id;

  -- Multiple transfers within one period (A -> B day 10, B -> C day 20 of 2026-07)
  v_stu_mt := (public.admit_student(v_t2, 'f2-mt-000001', v_ba, 'Multi Transfer', 'Parent MT', '9810000001', date '2026-06-01')->'student'->>'id')::uuid;
  perform public.transfer_student_batch(v_t2, 'f2-mt-tr-001', v_stu_mt, v_bb, date '2026-07-10', 'First July move', 1);
  perform public.transfer_student_batch(v_t2, 'f2-mt-tr-002', v_stu_mt, v_bc, date '2026-07-20', 'Second July move', 2);

  -- Mid-month reactivation: admitted A, deactivated Jun 15, reactivated Jul 10 into Batch B -> July uses Batch B!
  v_stu_mr := (public.admit_student(v_t2, 'f2-mr-000001', v_ba, 'Mid React', 'Parent MR', '9810000002', date '2026-05-01')->'student'->>'id')::uuid;
  perform public.deactivate_student(v_t2, 'f2-mr-de-001', v_stu_mr, date '2026-06-15', 'paused', 'Summer break', 1);
  perform public.reactivate_student(v_t2, 'f2-mr-re-001', v_stu_mr, v_bb, date '2026-07-10', 'Returned to B', 2);

  -- Anniversary month-end student (admitted 2026-01-31 -> Feb 2026 due date clamps to 2026-02-28)
  v_stu_an := (public.admit_student(v_t2, 'f2-an-000001', v_ba, 'Anniv Student', 'Parent AN', '9810000003', date '2026-01-31')->'student'->>'id')::uuid;

  -- Multi-transfer preview: July keeps A (₹1,000), August uses C (₹2,000)
  v_prev := public.preview_monthly_fee_generation(v_t2, '2026-07', 'student', v_stu_mt, null, 10);
  assert (v_prev->'items'->0->>'batch_id')::uuid = v_ba;
  assert (v_prev->'items'->0->>'original_paise')::bigint = 100000;
  v_prev := public.preview_monthly_fee_generation(v_t2, '2026-08', 'student', v_stu_mt, null, 10);
  assert (v_prev->'items'->0->>'batch_id')::uuid = v_bc;
  assert (v_prev->'items'->0->>'original_paise')::bigint = 200000;

  -- Mid-month reactivation preview: July uses reactivated Batch B (₹1,500), NOT pre-deactivation Batch A!
  v_prev := public.preview_monthly_fee_generation(v_t2, '2026-07', 'student', v_stu_mr, null, 10);
  assert (v_prev->'items'->0->>'batch_id')::uuid = v_bb;
  assert (v_prev->'items'->0->>'original_paise')::bigint = 150000;
  assert (v_prev->'items'->0->>'status') = 'generate';

  -- Billing settings change must invalidate preview_hash (40001)
  v_prev := public.preview_monthly_fee_generation(v_t2, '2026-02', 'student', v_stu_an, null, 10);
  v_prev_old_hash := v_prev->>'preview_hash';
  perform public.upsert_billing_settings(v_t2, 'f2-bs-anniv-1', null, 'manual', 'anniversary', 'full', 0, 10, 0, 0);
  begin
    perform public.execute_monthly_fee_generation(v_t2, 'f2-gen-stale-bs', '2026-02', 'student', v_stu_an, v_prev_old_hash, 'manual', true);
    raise exception 'billing settings change did not invalidate preview hash';
  exception when serialization_failure then null; end;

  -- Anniversary month-end clamping: 2026-02 due_date = 2026-02-28
  v_prev := public.preview_monthly_fee_generation(v_t2, '2026-02', 'student', v_stu_an, null, 10);
  assert (v_prev->'items'->0->>'due_date')::date = date '2026-02-28';

  -- Partial principal waiver + late-fee reconciliation (partial enabled vs full waiver -> 0 late fee)
  perform public.set_late_fee_policy(v_t2, 'f2-lfp-00001', true, 10, 0, 'fixed', 5000, 5000, true, date '2026-02-01');
  perform public.execute_monthly_fee_generation(v_t2, 'f2-gen-an-feb1', '2026-02', 'student', v_stu_an, v_prev->>'preview_hash', 'manual', true);
  select id into v_ch_id from public.fee_charges where institute_id = v_t2 and student_id = v_stu_an and period_month = '2026-02';
  v_waiv := public.grant_fee_waiver(v_t2, 'f2-waiv-part1', v_ch_id, 'partial', 40000, 'financial_hardship', 'Partial support', 'Approved waiver');
  assert (select original_paise = 100000 and waiver_paise = 40000 from public.fee_charges where id = v_ch_id);
  -- Remaining principal = ₹600 -> late fee still applies (₹50)
  assert ((public.get_fee_charge_late_preview(v_t2, v_ch_id, date '2026-03-10'))->>'assessed_late_paise')::bigint = 5000;
  -- Waive remaining ₹600 -> full principal waived, late fee drops to ₹0!
  perform public.grant_fee_waiver(v_t2, 'f2-waiv-rest1', v_ch_id, 'full', null, 'financial_hardship', 'Remainder waived', 'Approved waiver');
  assert (select original_paise = 100000 and waiver_paise = 100000 from public.fee_charges where id = v_ch_id);
  assert ((public.get_fee_charge_late_preview(v_t2, v_ch_id, date '2026-03-10'))->>'assessed_late_paise')::bigint = 0;
end $$;

-- Trusted internal automatic execution checks (missing settings, manual settings, automatic success + replay).
reset role;
do $$
declare
  v_t1 constant uuid := 'f1111111-1111-1111-1111-111111111111';
  v_t2 constant uuid := 'f2222222-2222-2222-2222-222222222222';
  v_f2_prev text;
  v_res jsonb;
  v_replay jsonb;
  v_ver bigint;
begin
  -- F1 has generation_mode='manual' -> automatic execution must be rejected (23514)!
  begin
    perform fee_private.execute_automatic_fee_generation(v_t1, 'auto-f1-man01', '2026-07', 'institute', null, 'placeholder');
    raise exception 'automatic run succeeded when generation_mode=manual';
  exception when check_violation then null; end;

  -- F3 has expired subscription -> automatic execution rejected (42501)!
  begin
    perform fee_private.execute_automatic_fee_generation('f3333333-3333-3333-3333-333333333333', 'auto-f3-exp01', '2026-07', 'institute', null, 'placeholder');
    raise exception 'automatic run succeeded on expired subscription';
  exception when insufficient_privilege then null; end;

  -- Delete F2's settings temporarily inside a subtransaction? No, check missing settings using F3? No, use a brand-new check:
  -- Temporarily update F2 via a fresh trusted test institute? Even simpler: create F4 (active Free, NO billing settings row).
  insert into public.institutes (id, name) values ('f4444444-4444-4444-4444-444444444444', 'FinTest NoSettings');
  insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at)
    values ('f4444444-4444-4444-4444-444444444444', 'free', 'free', 'active', '2025-01-01T00:00:00Z', null);
  begin
    perform fee_private.execute_automatic_fee_generation('f4444444-4444-4444-4444-444444444444', 'auto-f4-miss1', '2026-07', 'institute', null, 'placeholder');
    raise exception 'automatic run succeeded when billing settings row is missing';
  exception when check_violation then null; end;

  -- Switch F2 to generation_mode='automatic' and execute via internal path with matching preview_hash.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', 'f0000000-0000-0000-0000-000000000004', true);
  select version into v_ver from public.institute_billing_settings where institute_id = v_t2;
  perform public.upsert_billing_settings(v_t2, 'f2-bs-auto-01', v_ver, 'automatic', 'anniversary', 'full', 0, 10, 0, 0);
  v_f2_prev := public.preview_monthly_fee_generation(v_t2, '2026-07', 'institute', null, null, 50)->>'preview_hash';
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);

  v_res := fee_private.execute_automatic_fee_generation(v_t2, 'auto-f2-jul01', '2026-07', 'institute', null, v_f2_prev);
  assert (v_res->>'replayed')::boolean = false;
  assert (v_res->>'mode') = 'automatic';
  assert (select mode = 'automatic' from public.fee_generation_runs where id = (v_res->>'run_id')::uuid);

  -- Idempotent replay returns replayed=true
  v_replay := fee_private.execute_automatic_fee_generation(v_t2, 'auto-f2-jul01', '2026-07', 'institute', null, v_f2_prev);
  assert (v_replay->>'replayed')::boolean = true;
  assert (v_replay->>'run_id') = (v_res->>'run_id');

  -- Conflicting idempotency key reuse rejected (22023)
  begin
    perform fee_private.execute_automatic_fee_generation(v_t2, 'auto-f2-jul01', '2026-08', 'institute', null, v_f2_prev);
    raise exception 'conflicting automatic idempotency key allowed';
  exception when invalid_parameter_value then null; end;
end $$;

-- Accountant permissions: may read charges/config, denied ALL mutations & sensitive tables!
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000002';
do $$
declare
  v_t1 constant uuid := 'f1111111-1111-1111-1111-111111111111';
begin
  assert (public.get_fee_configuration(v_t1)) is not null;
  assert (select count(*) > 0 from public.fee_charges where institute_id = v_t1);
  assert (select count(*) = 0 from public.fee_waivers where institute_id = v_t1);
  assert (select count(*) = 0 from public.student_concessions where institute_id = v_t1);
  assert (select count(*) = 0 from public.financial_audit_logs where institute_id = v_t1);
  begin perform public.preview_monthly_fee_generation(v_t1, '2026-04'); raise exception 'acct preview allowed'; exception when insufficient_privilege then null; end;
  begin perform public.upsert_fee_category(v_t1, 'acct-cat-001', 'hack', 'Hack', 'monthly'); raise exception 'acct category allowed'; exception when insufficient_privilege then null; end;
end $$;

-- Suspended member denied reads & writes completely.
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000003';
do $$
begin
  assert (public.get_fee_configuration('f1111111-1111-1111-1111-111111111111')) is null;
  assert (select count(*) = 0 from public.fee_charges);
end $$;

-- Cross-institute isolation: F2 Admin sees zero F1 rows and cannot mutate F1.
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000004';
do $$
begin
  assert (select count(*) = 0 from public.fee_charges where institute_id = 'f1111111-1111-1111-1111-111111111111');
  assert (public.get_fee_configuration('f1111111-1111-1111-1111-111111111111')) is null;
  begin perform public.preview_monthly_fee_generation('f1111111-1111-1111-1111-111111111111', '2026-04'); raise exception 'cross-tenant preview allowed'; exception when insufficient_privilege then null; end;
end $$;

-- Expired subscription preserves reads, denies writes.
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000005';
do $$
begin
  assert (public.get_fee_configuration('f3333333-3333-3333-3333-333333333333')) is not null;
  begin perform public.upsert_fee_category('f3333333-3333-3333-3333-333333333333', 'exp-cat-0001', 'exp_fee', 'Exp Fee', 'monthly'); raise exception 'expired write allowed'; exception when insufficient_privilege then null; end;
end $$;

-- Large institute (>1,000 students) set-based generation & paginated preview test.
reset role;
insert into auth.users (id, email) values ('f0000000-0000-0000-0000-000000000099', 'big-admin@example.com');
insert into public.profiles (id, display_name) values ('f0000000-0000-0000-0000-000000000099', 'Big Admin');
insert into public.institutes (id, name) values ('f9999999-9999-9999-9999-999999999999', 'Big Scale Academy');
insert into public.subscription_plans (code, student_limit, admin_limit, accountant_limit, monthly_paise, yearly_paise)
  values ('test_scale', 2000, 1, 0, 0, 0);
insert into public.institute_subscriptions (institute_id, plan_code, billing_interval, status, starts_at, expires_at)
  values ('f9999999-9999-9999-9999-999999999999', 'test_scale', 'monthly', 'active', '2025-01-01T00:00:00Z', '2028-01-01T00:00:00Z');
insert into public.institute_memberships (institute_id, user_id, role, status)
  values ('f9999999-9999-9999-9999-999999999999', 'f0000000-0000-0000-0000-000000000099', 'admin', 'active');

set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000099';
do $$
declare
  v_big constant uuid := 'f9999999-9999-9999-9999-999999999999';
  v_ses uuid;
  v_cls uuid;
  v_bat uuid;
  v_prev jsonb;
  v_exec jsonb;
begin
  v_ses := (public.create_session(v_big, '2026 Ongoing', 'ongoing')).id;
  v_cls := (public.create_class(v_big, v_ses, 'Mass Batch', null, 100000, true, 'All Students')).id;
  select id into v_bat from public.batches where institute_id = v_big and class_id = v_cls;
end $$;

reset role;
insert into public.students (institute_id, student_id, name, guardian_name, mobile, batch_id, admitted_on, active)
select 'f9999999-9999-9999-9999-999999999999',
       'BIG-' || lpad(g::text, 4, '0'),
       'Student ' || g,
       'Parent ' || g,
       '98' || lpad(g::text, 8, '0'),
       b.id,
       date '2026-01-01',
       true
from generate_series(1, 1050) g
cross join (select id from public.batches where institute_id = 'f9999999-9999-9999-9999-999999999999' limit 1) b;

set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-000000000099';
do $$
declare
  v_big constant uuid := 'f9999999-9999-9999-9999-999999999999';
  v_prev jsonb;
  v_exec jsonb;
begin
  v_prev := public.preview_monthly_fee_generation(v_big, '2026-05', 'institute', null, null, 50);
  assert jsonb_array_length(v_prev->'items') = 50;
  assert (v_prev->'summary'->>'new_count')::int = 1050;
  assert (v_prev->'summary'->>'new_net_paise')::bigint = 105000000;
  v_exec := public.execute_monthly_fee_generation(v_big, 'big-gen-05-001', '2026-05', 'institute', null, v_prev->>'preview_hash', 'manual', true);
  assert (v_exec->>'generated_count')::int = 1050;
  assert (select count(*) = 1050 from public.fee_charges where institute_id = v_big and period_month = '2026-05');
end $$;
reset role;
