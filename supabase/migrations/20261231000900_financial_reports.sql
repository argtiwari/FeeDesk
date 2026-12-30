-- Phase 06B.3 — Real Financial Dashboard, Reports, Pending Fees & Student Statement Read Interfaces
-- Numbered 20261231000900 to sit strictly after:
--   20261224000100_foundation.sql
--   20261224000200_admissions_and_terms.sql
--   20261224000300_onboarding.sql
--   (20261224000400_account_settings.sql reserved by pending PR #10)
--   20261226000500_classes_batches_foundation.sql
--   20261228000600_student_lifecycle.sql
--   20261229000700_fee_generation_foundation.sql
--   20261230000800_payment_ledger.sql (PR #19)
--
-- Strictly read-only interfaces + targeted reporting indexes.
-- Zero duplication of payment writes, zero pricing changes (Free 49 / Starter 250 / Growth 750),
-- zero permanent PDF/image blobs, zero automatic message sending.
-- All monetary values computed strictly as integer paise (bigint). Asia/Kolkata business dates.

-- ---------------------------------------------------------------------------
-- 1. Targeted reporting indexes (avoid seq-scans for >1,000-student institutes)
-- ---------------------------------------------------------------------------
create index if not exists payments_by_institute_paid_on
  on public.payments (institute_id, paid_on, status);
create index if not exists payments_by_collector_date
  on public.payments (institute_id, collected_by, paid_on);
create index if not exists payment_refunds_by_institute_date
  on public.payment_refunds (institute_id, refunded_on);
create index if not exists payment_allocations_by_inst_period
  on public.payment_allocations (institute_id, period_month, charge_id);
create index if not exists fee_waivers_by_institute_date
  on public.fee_waivers (institute_id, created_at desc);
create index if not exists late_fee_waivers_by_institute_date
  on public.late_fee_waivers (institute_id, created_at desc);
create index if not exists correction_requests_pending_inst
  on public.payment_correction_requests (institute_id, requested_at desc)
  where status = 'pending';
create index if not exists payments_by_institute_reversed_on
  on public.payments (institute_id, ((reversed_at at time zone 'Asia/Kolkata')::date))
  where status = 'cancelled';

-- ---------------------------------------------------------------------------
-- 2. Internal shared helpers (Hamilton rounding + single-scan balance view)
-- ---------------------------------------------------------------------------
create function fee_private.compute_rounded_percentages(p_values bigint[]) returns integer[]
language plpgsql immutable strict set search_path = '' as $$
declare
  v_len integer := coalesce(array_length(p_values, 1), 0);
  v_total numeric := 0;
  v_res integer[];
  v_rem integer := 100;
  v_idx integer;
begin
  if v_len = 0 then
    return array[]::integer[];
  end if;
  v_res := array_fill(0, array[v_len]);
  for v_idx in 1..v_len loop
    v_total := v_total + greatest(0::bigint, coalesce(p_values[v_idx], 0));
  end loop;
  if v_total <= 0 then
    return v_res;
  end if;
  for v_idx in 1..v_len loop
    v_res[v_idx] := floor((greatest(0::bigint, coalesce(p_values[v_idx], 0))::numeric * 100) / v_total)::integer;
    v_rem := v_rem - v_res[v_idx];
  end loop;
  -- Distribute remaining percentage points by largest remainder (stable tie-break by index ASC).
  for v_idx in
    select i
    from generate_series(1, v_len) g(i)
    order by ((greatest(0::bigint, coalesce(p_values[i], 0))::numeric * 100) % v_total) desc, i asc
    limit greatest(0, v_rem)
  loop
    v_res[v_idx] := v_res[v_idx] + 1;
  end loop;
  return v_res;
end $$;

create function fee_private.report_charge_balances(
  p_institute_id uuid,
  p_as_of_date date,
  p_student_id uuid default null
) returns table (
  charge_id uuid,
  student_id uuid,
  session_id uuid,
  class_id uuid,
  batch_id uuid,
  period_month text,
  category_code text,
  due_date date,
  original_paise bigint,
  discount_paise bigint,
  waiver_paise bigint,
  paid_principal_paise bigint,
  principal_balance_paise bigint,
  late_fee_gross_paise bigint,
  late_fee_waived_paise bigint,
  paid_late_paise bigint,
  late_fee_balance_paise bigint,
  total_balance_paise bigint,
  is_future boolean,
  is_overdue boolean,
  days_past_due integer
)
language sql stable set search_path = '' as $$
  with ctx as (select to_char(p_as_of_date, 'YYYY-MM') as cur_ym),
  raw as (
    select
      c.id as charge_id,
      c.student_id,
      c.session_id,
      c.class_id,
      c.batch_id,
      c.period_month,
      c.category_code,
      c.due_date,
      c.original_paise,
      c.discount_paise,
      c.waiver_paise,
      c.paid_principal_paise,
      greatest(0::bigint, greatest(0::bigint, c.original_paise - c.discount_paise - c.waiver_paise) - c.paid_principal_paise) as p_bal,
      coalesce(
        c.assessed_late_paise,
        fee_private.calc_late_fee_paise(
          c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
          c.due_date, p_as_of_date,
          coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )
      ) as lf_gross,
      c.late_fee_waived_paise,
      c.paid_late_paise,
      c.period_month > ctx.cur_ym as is_future
    from public.fee_charges c, ctx
    where c.institute_id = p_institute_id and (p_student_id is null or c.student_id = p_student_id)
  )
  select
    r.charge_id, r.student_id, r.session_id, r.class_id, r.batch_id,
    r.period_month, r.category_code, r.due_date,
    r.original_paise, r.discount_paise, r.waiver_paise,
    r.paid_principal_paise, r.p_bal,
    r.lf_gross, r.late_fee_waived_paise, r.paid_late_paise,
    greatest(0::bigint, r.lf_gross - r.late_fee_waived_paise - r.paid_late_paise) as lf_bal,
    r.p_bal + greatest(0::bigint, r.lf_gross - r.late_fee_waived_paise - r.paid_late_paise) as tot_bal,
    r.is_future,
    (not r.is_future and r.due_date < p_as_of_date and (r.p_bal + greatest(0::bigint, r.lf_gross - r.late_fee_waived_paise - r.paid_late_paise)) > 0) as is_overdue,
    case when (r.p_bal + greatest(0::bigint, r.lf_gross - r.late_fee_waived_paise - r.paid_late_paise)) > 0 and r.due_date < p_as_of_date
         then (p_as_of_date - r.due_date) else 0 end as days_past_due
  from raw r;
$$;

revoke all on function fee_private.compute_rounded_percentages(bigint[]) from public, anon, authenticated, service_role;
revoke all on function fee_private.report_charge_balances(uuid, date, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Financial Dashboard RPC (server-side aggregation, Asia/Kolkata)
-- ---------------------------------------------------------------------------
create function public.get_financial_dashboard(
  p_institute_id uuid,
  p_month text default null,
  p_as_of_date date default null,
  p_recent_limit integer default 10
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_month text := coalesce(nullif(btrim(p_month), ''), to_char(v_today, 'YYYY-MM'));
  v_m_start date;
  v_m_end date;
  v_lim integer := greatest(1, least(coalesce(p_recent_limit, 10), 50));
  v_today_gross bigint := 0;
  v_today_refunds bigint := 0;
  v_today_reversals bigint := 0;
  v_month_gross bigint := 0;
  v_month_active_gross bigint := 0;
  v_month_refunds bigint := 0;
  v_month_reversals bigint := 0;
  v_month_completed bigint := 0;
  v_month_cancelled bigint := 0;
  v_overdue bigint := 0;
  v_cur_due bigint := 0;
  v_upcoming bigint := 0;
  v_pending_students bigint := 0;
  v_credits bigint := 0;
  v_disc_total bigint := 0;
  v_adv_disc bigint := 0;
  v_waiv_p bigint := 0;
  v_waiv_lf bigint := 0;
  v_pending_corr bigint := 0;
  v_cash bigint := 0; v_upi bigint := 0; v_bank bigint := 0; v_cheque bigint := 0; v_other bigint := 0;
  v_cash_rev bigint := 0; v_upi_rev bigint := 0; v_bank_rev bigint := 0; v_cheque_rev bigint := 0; v_other_rev bigint := 0;
  v_cash_rfd bigint := 0; v_upi_rfd bigint := 0; v_bank_rfd bigint := 0; v_cheque_rfd bigint := 0; v_other_rfd bigint := 0;
  v_pct integer[];
  v_recent jsonb := '[]'::jsonb;
  v_recon jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if not fee_private.valid_period_month(v_month) then
    raise exception 'Invalid month (expected YYYY-MM)' using errcode = '22023';
  end if;
  v_m_start := fee_private.month_start(v_month);
  v_m_end := fee_private.month_end(v_month);

  -- Transaction-event model (matches student statements across every date range):
  --   gross     = ALL original payment events attributed to payments.paid_on (never erased on later reversal)
  --   reversals = cancelled receipts attributed to (reversed_at AT TIME ZONE 'Asia/Kolkata')::date
  --   refunds   = refunds attributed to payment_refunds.refunded_on
  --   net       = gross - reversals - refunds
  v_recon := public.get_financial_reconciliation(p_institute_id, v_m_start, v_m_end);
  v_month_gross := (v_recon->>'event_gross_paise')::bigint;
  v_month_active_gross := (v_recon->>'gross_collection_paise')::bigint;
  v_month_completed := (v_recon->>'completed_receipt_count')::bigint;
  v_month_cancelled := (v_recon->>'cancelled_receipt_count')::bigint;
  v_month_reversals := (v_recon->>'reversals_paise')::bigint;
  v_month_refunds := (v_recon->>'total_refunds_paise')::bigint;

  -- The selected month need not include the dashboard business date.
  select coalesce(sum(total_received_paise), 0) into v_today_gross
  from public.payments where institute_id = p_institute_id and paid_on = v_today;
  select coalesce(sum(total_received_paise), 0) into v_today_reversals
  from public.payments where institute_id = p_institute_id and status = 'cancelled'
    and (reversed_at at time zone 'Asia/Kolkata')::date = v_today;
  select coalesce(sum(amount_paise), 0) into v_today_refunds
  from public.payment_refunds where institute_id = p_institute_id and refunded_on = v_today;

  select
    coalesce(sum(s.amount_paise) filter (where s.method = 'Cash' and p.paid_on between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'UPI' and p.paid_on between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Bank Transfer' and p.paid_on between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Cheque' and p.paid_on between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Other' and p.paid_on between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Cash' and p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'UPI' and p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Bank Transfer' and p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Cheque' and p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end), 0)::bigint,
    coalesce(sum(s.amount_paise) filter (where s.method = 'Other' and p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end), 0)::bigint
  into v_cash, v_upi, v_bank, v_cheque, v_other,
       v_cash_rev, v_upi_rev, v_bank_rev, v_cheque_rev, v_other_rev
  from public.payment_splits s
  join public.payments p on p.institute_id = s.institute_id and p.id = s.payment_id
  where s.institute_id = p_institute_id
    and (p.paid_on between v_m_start and v_m_end or
      (p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between v_m_start and v_m_end));

  select
    coalesce(sum(amount_paise) filter (where method = 'Cash'), 0)::bigint,
    coalesce(sum(amount_paise) filter (where method = 'UPI'), 0)::bigint,
    coalesce(sum(amount_paise) filter (where method = 'Bank Transfer'), 0)::bigint,
    coalesce(sum(amount_paise) filter (where method = 'Cheque'), 0)::bigint,
    coalesce(sum(amount_paise) filter (where method = 'Other'), 0)::bigint
  into v_cash_rfd, v_upi_rfd, v_bank_rfd, v_cheque_rfd, v_other_rfd
  from public.payment_refunds
  where institute_id = p_institute_id and refunded_on between v_m_start and v_m_end;

  v_pct := fee_private.compute_rounded_percentages(array[v_cash, v_upi, v_bank, v_cheque, v_other]);

  -- Exact institute-wide outstanding, overdue, upcoming, discounts, and pending student count.
  with ch as (select * from fee_private.report_charge_balances(p_institute_id, v_today)),
       stu as (
         select
           student_id,
           sum(total_balance_paise) filter (where is_overdue) as ov,
           sum(total_balance_paise) filter (where not is_future and not is_overdue) as cur
         from ch
         group by student_id
       )
  select
    coalesce((select sum(total_balance_paise) filter (where is_overdue) from ch), 0)::bigint,
    coalesce((select sum(total_balance_paise) filter (where not is_future and not is_overdue) from ch), 0)::bigint,
    coalesce((select sum(total_balance_paise) filter (where is_future) from ch), 0)::bigint,
    coalesce((select sum(discount_paise) from ch), 0)::bigint,
    coalesce((select count(*) from stu where coalesce(ov, 0) + coalesce(cur, 0) > 0), 0)::bigint
  into v_overdue, v_cur_due, v_upcoming, v_disc_total, v_pending_students;

  -- Advance discounts currently active (completed allocations minus clawbacks).
  select greatest(0::bigint,
    coalesce((
      select sum(a.advance_discount_paise)::bigint
      from public.payment_allocations a
      join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
      where a.institute_id = p_institute_id and p.status = 'completed'
    ), 0::bigint)
    - coalesce((
      select sum(ri.discount_clawback_paise)::bigint
      from public.payment_refund_items ri
      where ri.institute_id = p_institute_id
    ), 0::bigint)
  ) into v_adv_disc;

  select coalesce(sum(amount_paise), 0)::bigint into v_waiv_p
  from public.fee_waivers where institute_id = p_institute_id;
  select coalesce(sum(amount_paise), 0)::bigint into v_waiv_lf
  from public.late_fee_waivers where institute_id = p_institute_id;

  select coalesce(sum(signed_delta_paise), 0)::bigint into v_credits
  from public.student_credit_ledger where institute_id = p_institute_id;

  select count(*)::bigint into v_pending_corr
  from public.payment_correction_requests
  where institute_id = p_institute_id and status = 'pending';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'receipt_no', p.receipt_no,
    'student_id', p.student_id,
    'student_name', s.name,
    'student_code', s.student_id,
    'paid_on', p.paid_on,
    'paid_at', p.paid_at,
    'total_received_paise', p.total_received_paise,
    'effective_received_paise', case when p.status = 'completed' then p.total_received_paise else 0::bigint end,
    'credit_used_paise', p.credit_used_paise,
    'credit_added_paise', p.credit_added_paise,
    'status', p.status,
    'collector_name', p.collector_name,
    'methods', coalesce((
      select string_agg(sp.method, ' + ' order by sp.sort_order)
      from public.payment_splits sp where sp.institute_id = p.institute_id and sp.payment_id = p.id
    ), 'Credit')
  ) order by p.paid_at desc, p.id desc), '[]'::jsonb)
  into v_recent
  from (
    select * from public.payments
    where institute_id = p_institute_id
    order by paid_at desc, id desc
    limit v_lim
  ) p
  join public.students s on s.institute_id = p.institute_id and s.id = p.student_id;



  return jsonb_build_object(
    'as_of_date', v_today,
    'selected_month', v_month,
    'reporting_model', 'transaction_event',
    'today_gross_collection_paise', v_today_gross,
    'today_refunds_paise', v_today_refunds,
    'today_reversals_paise', v_today_reversals,
    'today_net_collection_paise', v_today_gross - v_today_reversals - v_today_refunds,
    'month_gross_collection_paise', v_month_gross,
    'month_active_receipt_gross_paise', v_month_active_gross,
    'month_refunds_paise', v_month_refunds,
    'month_reversals_paise', v_month_reversals,
    'month_net_collection_paise', v_month_gross - v_month_reversals - v_month_refunds,
    'completed_receipt_count', v_month_completed,
    'cancelled_receipt_count', v_month_cancelled,
    'overdue_paise', v_overdue,
    'current_due_only_paise', v_cur_due,
    'current_outstanding_paise', v_overdue + v_cur_due,
    'upcoming_charges_paise', v_upcoming,
    'available_student_credits_paise', v_credits,
    'pending_student_count', v_pending_students,
    'total_discounts_paise', v_disc_total,
    'advance_discounts_paise', v_adv_disc,
    'concession_discounts_paise', greatest(0::bigint, v_disc_total - v_adv_disc),
    'total_principal_waivers_paise', v_waiv_p,
    'total_late_fee_waivers_paise', v_waiv_lf,
    'combined_concessions_paise', v_disc_total + v_waiv_p + v_waiv_lf,
    'pending_correction_requests_count', v_pending_corr,
    'payment_method_breakdown', jsonb_build_array(
      jsonb_build_object('method', 'Cash', 'gross_paise', v_cash, 'reversals_paise', v_cash_rev, 'refunds_paise', v_cash_rfd, 'net_paise', v_cash - v_cash_rev - v_cash_rfd, 'amount_paise', v_cash - v_cash_rev - v_cash_rfd, 'percent', v_pct[1]),
      jsonb_build_object('method', 'UPI', 'gross_paise', v_upi, 'reversals_paise', v_upi_rev, 'refunds_paise', v_upi_rfd, 'net_paise', v_upi - v_upi_rev - v_upi_rfd, 'amount_paise', v_upi - v_upi_rev - v_upi_rfd, 'percent', v_pct[2]),
      jsonb_build_object('method', 'Bank Transfer', 'gross_paise', v_bank, 'reversals_paise', v_bank_rev, 'refunds_paise', v_bank_rfd, 'net_paise', v_bank - v_bank_rev - v_bank_rfd, 'amount_paise', v_bank - v_bank_rev - v_bank_rfd, 'percent', v_pct[3]),
      jsonb_build_object('method', 'Cheque', 'gross_paise', v_cheque, 'reversals_paise', v_cheque_rev, 'refunds_paise', v_cheque_rfd, 'net_paise', v_cheque - v_cheque_rev - v_cheque_rfd, 'amount_paise', v_cheque - v_cheque_rev - v_cheque_rfd, 'percent', v_pct[4]),
      jsonb_build_object('method', 'Other', 'gross_paise', v_other, 'reversals_paise', v_other_rev, 'refunds_paise', v_other_rfd, 'net_paise', v_other - v_other_rev - v_other_rfd, 'amount_paise', v_other - v_other_rev - v_other_rfd, 'percent', v_pct[5])
    ),
    'recent_transactions', v_recent,
    'is_balanced', coalesce((v_recon->>'is_balanced')::boolean, false)
  );
end $$;

-- ---------------------------------------------------------------------------
-- 4. Pending Fees Directory RPC (exact totals + stable cursor pagination)
-- ---------------------------------------------------------------------------
create function public.get_pending_fees_directory(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_active_filter text default 'all',       -- 'all' | 'active' | 'inactive'
  p_search text default null,
  p_dues_filter text default 'pending_now', -- 'pending_now' | 'overdue_only' | 'all_with_ledger'
  p_sort text default 'highest_due',        -- 'highest_due' | 'oldest_overdue'
  p_after_sort_value bigint default null,
  p_after_student_id uuid default null,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_q_like text;
  v_q_phone text;
  v_totals jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_sort bigint;
  v_next_id uuid;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_active_filter is null or p_active_filter not in ('all', 'active', 'inactive') then
    raise exception 'Invalid active filter' using errcode = '22023';
  end if;
  if p_dues_filter is null or p_dues_filter not in ('pending_now', 'overdue_only', 'all_with_ledger') then
    raise exception 'Invalid dues filter' using errcode = '22023';
  end if;
  if p_sort is null or p_sort not in ('highest_due', 'oldest_overdue') then
    raise exception 'Invalid sort order' using errcode = '22023';
  end if;

  if (p_after_student_id is null) <> (p_after_sort_value is null) or p_after_sort_value < 0 then
    raise exception 'Invalid directory cursor' using errcode = '22023';
  end if;
  if v_q is not null then
    v_q_like := replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    if v_q ~ '^[+0-9 ()-]+$' and length(fee_private.normalize_phone(v_q)) >= 3 then
      v_q_phone := fee_private.normalize_phone(v_q);
    end if;
  end if;

  with ch as (select * from fee_private.report_charge_balances(p_institute_id, v_today)),
       cred as (
         select student_id, greatest(0::bigint, coalesce(sum(signed_delta_paise), 0))::bigint as bal
         from public.student_credit_ledger
         where institute_id = p_institute_id
         group by student_id
       ),
       per_stu as (
         select
           s.id as student_id,
           s.student_id as student_code,
           s.name as student_name,
           s.mobile,
           count(ch.charge_id) > 0 or cr.bal is not null as has_ledger,
           s.active,
           s.batch_id,
           b.name as batch_name,
           b.class_id,
           c.name as class_name,
           coalesce(sum(ch.total_balance_paise) filter (where ch.is_overdue), 0)::bigint as overdue_paise,
           coalesce(sum(ch.total_balance_paise) filter (where not ch.is_future and not ch.is_overdue), 0)::bigint as current_due_paise,
           coalesce(sum(ch.total_balance_paise) filter (where ch.is_future), 0)::bigint as upcoming_paise,
           coalesce(max(ch.days_past_due) filter (where ch.is_overdue), 0)::integer as oldest_due_days,
           coalesce(cr.bal, 0)::bigint as credit_paise
         from public.students s
         join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
         join public.classes c on c.institute_id = b.institute_id and c.id = b.class_id
         left join ch on ch.student_id = s.id
         left join cred cr on cr.student_id = s.id
         where s.institute_id = p_institute_id
         group by s.id, s.student_id, s.name, s.mobile, s.active, s.batch_id, b.name, b.class_id, c.name, cr.bal
       ),
       filtered as (
         select
           ps.*,
           (ps.overdue_paise + ps.current_due_paise) as current_outstanding_paise,
           greatest(0::bigint, ps.overdue_paise + ps.current_due_paise - ps.credit_paise) as payable_now_paise,
           case when p_sort = 'oldest_overdue' then ps.oldest_due_days::bigint else (ps.overdue_paise + ps.current_due_paise) end as sort_value
         from per_stu ps
         where (p_class_id is null or ps.class_id = p_class_id)
           and (p_batch_id is null or ps.batch_id = p_batch_id)
           and (p_active_filter = 'all' or (p_active_filter = 'active' and ps.active) or (p_active_filter = 'inactive' and not ps.active))
           and (
             (p_dues_filter = 'all_with_ledger' and ps.has_ledger)
             or (p_dues_filter = 'pending_now' and ps.overdue_paise + ps.current_due_paise > 0)
             or (p_dues_filter = 'overdue_only' and ps.overdue_paise > 0)
           )
           and (
             v_q is null
             or lower(ps.student_name) like v_q_like escape '\'
             or lower(ps.student_code) like v_q_like escape '\'
             or (v_q_phone is not null and fee_private.normalize_phone(ps.mobile) like v_q_phone || '%')
           )
       ),
       paged as (
         select *
         from filtered f
         where p_after_student_id is null
            or (f.sort_value, f.student_id) < (p_after_sort_value, p_after_student_id)
         order by f.sort_value desc, f.student_id desc
         limit v_lim + 1
       ),
       trimmed as (
         select *, row_number() over (order by sort_value desc, student_id desc) as rn
         from paged
       )
  select
    jsonb_build_object(
      'student_count', coalesce((select count(*) from filtered), 0)::bigint,
      'overdue_paise', coalesce((select sum(overdue_paise) from filtered), 0)::bigint,
      'current_due_paise', coalesce((select sum(current_due_paise) from filtered), 0)::bigint,
      'current_outstanding_paise', coalesce((select sum(current_outstanding_paise) from filtered), 0)::bigint,
      'upcoming_excluded_paise', coalesce((select sum(upcoming_paise) from filtered), 0)::bigint,
      'credit_balance_paise', coalesce((select sum(credit_paise) from filtered), 0)::bigint,
      'payable_now_paise', coalesce((select sum(payable_now_paise) from filtered), 0)::bigint
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', t.student_id,
        'student_code', t.student_code,
        'student_name', t.student_name,
        'active', t.active,
        'class_id', t.class_id,
        'class_name', t.class_name,
        'batch_id', t.batch_id,
        'batch_name', t.batch_name,
        'overdue_paise', t.overdue_paise,
        'current_due_paise', t.current_due_paise,
        'current_outstanding_paise', t.current_outstanding_paise,
        'upcoming_paise', t.upcoming_paise,
        'credit_balance_paise', t.credit_paise,
        'payable_now_paise', t.payable_now_paise,
        'oldest_due_days', t.oldest_due_days,
        'sort_value', t.sort_value
      ) order by t.sort_value desc, t.student_id desc)
      from trimmed t where t.rn <= v_lim
    ), '[]'::jsonb),
    coalesce((select count(*) > v_lim from paged), false),
    (select t.sort_value from trimmed t where t.rn = v_lim),
    (select t.student_id from trimmed t where t.rn = v_lim)
  into v_totals, v_rows, v_has_more, v_next_sort, v_next_id;

  return jsonb_build_object(
    'as_of_date', v_today,
    'totals', v_totals,
    'items', v_rows,
    'has_more', v_has_more,
    'next_cursor', case when v_has_more then jsonb_build_object('sort_value', v_next_sort, 'student_id', v_next_id) else null end
  );
end $$;

-- ---------------------------------------------------------------------------
-- 5. Enhanced Student Statement Report (includes charge_kind + allocations +
--    credit memo without double counting)
-- ---------------------------------------------------------------------------
create function public.get_student_statement_report(
  p_institute_id uuid,
  p_student_id uuid,
  p_from_date date,
  p_to_date date,
  p_redact_internal_notes boolean default true,
  p_as_of_date date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_is_admin boolean;
  v_redact boolean;
  v_acct jsonb;
  v_opening bigint := 0;
  v_running bigint := 0;
  v_period_debits bigint := 0;
  v_period_credits bigint := 0;
  v_ev record;
  v_rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date then
    raise exception 'Invalid statement date range' using errcode = '22023';
  end if;
  if not exists (select 1 from public.students where institute_id = p_institute_id and id = p_student_id) then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  v_is_admin := fee_private.member(p_institute_id, true);
  v_redact := coalesce(p_redact_internal_notes, true) or not v_is_admin;
  v_acct := fee_private.compute_student_account(p_institute_id, p_student_id, v_today);

  for v_ev in
    with raw as (
      select 'chg-' || c.id as eid, c.due_date as dt, 1 as rnk, c.created_at as ts,
             'charge' as kind, c.charge_kind as sub_kind, c.description as lbl, c.period_month as ref,
             c.original_paise as debit, 0::bigint as credit, 0::bigint as memo_paise, '[]'::jsonb as allocs
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id
      union all
      select 'disc-' || c.id, c.due_date, 2, c.created_at,
             'discount', 'discount', case when v_redact then 'Approved fee discount' else 'Discount applied' end, c.period_month,
             0::bigint, c.discount_paise, 0::bigint, '[]'::jsonb
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id and c.discount_paise > 0
      union all
      select 'wav-' || w.id, (w.created_at at time zone 'Asia/Kolkata')::date, 3, w.created_at,
             'waiver', w.kind, case when v_redact then w.parent_label else w.parent_label || ': ' || w.internal_reason_note end, w.period_month,
             0::bigint, w.amount_paise, 0::bigint, '[]'::jsonb
      from public.fee_waivers w
      where w.institute_id = p_institute_id and w.student_id = p_student_id
      union all
      select 'late-' || c.charge_id, c.due_date, 4, null::timestamptz,
             'late_fee', 'late_fee', 'Late fee (' || c.period_month || ')', c.period_month,
             c.late_fee_gross_paise, 0::bigint, 0::bigint, '[]'::jsonb
      from fee_private.report_charge_balances(p_institute_id, v_today, p_student_id) c
      where c.student_id = p_student_id and c.late_fee_gross_paise > 0
      union all
      select 'lwav-' || lw.id, (lw.created_at at time zone 'Asia/Kolkata')::date, 5, lw.created_at,
             'late_fee_waiver', 'late_fee', case when v_redact then lw.parent_label else lw.parent_label || ': ' || lw.internal_reason_note end, null::text,
             0::bigint, lw.amount_paise, 0::bigint, '[]'::jsonb
      from public.late_fee_waivers lw
      where lw.institute_id = p_institute_id and lw.student_id = p_student_id
      union all
      select 'pay-' || p.id, p.paid_on, 6, p.paid_at,
             'payment', p.status, 'Payment received', p.receipt_no,
             0::bigint, p.total_received_paise, p.credit_added_paise,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                 'charge_id', a.charge_id, 'period_month', a.period_month, 'category_code', a.category_code,
                 'principal_paise', a.principal_paise, 'late_fee_paise', a.late_fee_paise,
                 'advance_discount_paise', a.advance_discount_paise
               ) order by a.period_month, a.charge_id)
               from public.payment_allocations a
               where a.institute_id = p.institute_id and a.payment_id = p.id
             ), '[]'::jsonb)
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.total_received_paise > 0
      union all
      select 'cred-' || p.id, p.paid_on, 7, p.paid_at,
             'credit_applied', 'memo', 'Existing credit applied', p.receipt_no,
             0::bigint, 0::bigint, p.credit_used_paise,
             -- Mixed receipts already expose these allocations on the payment row.
             case when p.total_received_paise > 0 then '[]'::jsonb else coalesce((
               select jsonb_agg(jsonb_build_object(
                 'charge_id', a.charge_id, 'period_month', a.period_month, 'category_code', a.category_code,
                 'principal_paise', a.principal_paise, 'late_fee_paise', a.late_fee_paise
               ) order by a.period_month, a.charge_id)
               from public.payment_allocations a
               where a.institute_id = p.institute_id and a.payment_id = p.id
             ), '[]'::jsonb) end
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.credit_used_paise > 0
      union all
      select 'undo-cred-' || p.id, (p.reversed_at at time zone 'Asia/Kolkata')::date, 10, p.reversed_at,
        'credit_applied_reversal', 'memo', 'Existing credit restored', p.receipt_no,
        0::bigint, 0::bigint, -p.credit_used_paise, '[]'::jsonb
      from public.payments p
      where p.institute_id = p_institute_id and p.status = 'cancelled' and p.credit_used_paise > 0
      union all
      select 'ref-' || r.id, r.refunded_on, 8, r.created_at,
             'refund', r.refund_kind, case when v_redact then r.parent_label else r.parent_label || ': ' || r.reason end, r.refund_no,
             r.amount_paise, 0::bigint, r.advance_discount_clawback_paise, '[]'::jsonb
      from public.payment_refunds r
      where r.institute_id = p_institute_id and r.student_id = p_student_id
      union all
      select 'rev-' || p.id, (p.reversed_at at time zone 'Asia/Kolkata')::date, 9, p.reversed_at,
             'reversal', case when not v_redact then p.reversal_reason_code end, case when v_redact then coalesce(p.reversal_parent_label, 'Receipt cancelled') else coalesce(p.reversal_reason, 'Receipt cancelled') end, p.receipt_no,
             p.total_received_paise, 0::bigint, 0::bigint, '[]'::jsonb
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.status = 'cancelled' and p.total_received_paise > 0
    )
    select * from raw
    where dt <= p_to_date and (debit > 0 or credit > 0 or kind in ('credit_applied','credit_applied_reversal'))
    order by dt asc, rnk asc, ts asc, eid asc
  loop
    if v_ev.dt < p_from_date then
      v_opening := v_opening + v_ev.debit - v_ev.credit;
    elsif v_ev.dt <= p_to_date then
      if jsonb_array_length(v_rows) = 0 then
        v_running := v_opening;
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
          'id', 'opening', 'date', p_from_date, 'kind', 'opening', 'sub_kind', null,
          'label', 'Opening balance', 'ref', null, 'debit_paise', 0, 'credit_paise', 0,
          'memo_paise', 0, 'running_balance_paise', v_opening, 'allocations', '[]'::jsonb
        ));
      end if;
      v_running := v_running + v_ev.debit - v_ev.credit;
      v_period_debits := v_period_debits + v_ev.debit;
      v_period_credits := v_period_credits + v_ev.credit;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object(
        'id', v_ev.eid, 'date', v_ev.dt, 'kind', v_ev.kind, 'sub_kind', v_ev.sub_kind,
        'label', v_ev.lbl, 'ref', v_ev.ref, 'debit_paise', v_ev.debit, 'credit_paise', v_ev.credit,
        'memo_paise', v_ev.memo_paise, 'running_balance_paise', v_running, 'allocations', v_ev.allocs
      ));
    end if;
  end loop;

  if jsonb_array_length(v_rows) = 0 then
    v_running := v_opening;
    v_rows := jsonb_build_array(jsonb_build_object(
      'id', 'opening', 'date', p_from_date, 'kind', 'opening', 'sub_kind', null,
      'label', 'Opening balance', 'ref', null, 'debit_paise', 0, 'credit_paise', 0,
      'memo_paise', 0, 'running_balance_paise', v_opening, 'allocations', '[]'::jsonb
    ));
  end if;
  v_rows := v_rows || jsonb_build_array(jsonb_build_object(
    'id', 'closing', 'date', p_to_date, 'kind', 'closing', 'sub_kind', null,
    'label', 'Closing balance', 'ref', null, 'debit_paise', 0, 'credit_paise', 0,
    'memo_paise', 0, 'running_balance_paise', v_running, 'allocations', '[]'::jsonb
  ));

  return jsonb_build_object(
    'student_id', p_student_id,
    'from_date', p_from_date,
    'to_date', p_to_date,
    'redacted', v_redact,
    'opening_balance_paise', v_opening,
    'total_debits_paise', v_period_debits,
    'total_credits_paise', v_period_credits,
    'closing_balance_paise', v_running,
    'current_payable_now_paise', (v_acct->>'total_payable_now_paise')::bigint,
    'upcoming_charges_paise', (v_acct->>'future_charges_paise')::bigint,
    'credit_balance_paise', (v_acct->>'credit_balance_paise')::bigint,
    'net_ledger_balance_paise', (v_acct->>'net_ledger_balance_paise')::bigint,
    'rows', v_rows
  );
end $$;

-- ---------------------------------------------------------------------------
-- 6. Collection Report RPC (daily, monthly, custom range, class, batch,
--    accountant, method — historical attribution!)
-- ---------------------------------------------------------------------------
create function public.get_collection_report(
  p_institute_id uuid,
  p_from_date date,
  p_to_date date,
  p_group_by text default 'day' -- 'day' | 'month' | 'class' | 'batch' | 'accountant' | 'method' | 'summary'
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_gross bigint := 0;
  v_refunds bigint := 0;
  v_reversals bigint := 0;
  v_credit_refunds bigint;
  v_unalloc_credit bigint := 0;
  v_credit_used bigint := 0;
  v_rows jsonb := '[]'::jsonb;
  v_attribution text;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if p_group_by is null or p_group_by not in ('day', 'month', 'class', 'batch', 'accountant', 'method', 'summary') then
    raise exception 'Invalid group_by' using errcode = '22023';
  end if;

  -- Transaction-event semantics matching student statements:
  --   gross     = ALL payments posted on paid_on in [p_from_date, p_to_date] (never retroactively erased)
  --   reversals = cancelled receipts whose reversed_at (Asia/Kolkata date) falls in [p_from_date, p_to_date]
  --   refunds   = refunds whose refunded_on falls in [p_from_date, p_to_date]
  --   net       = gross - reversals - refunds
  select
    coalesce(sum(total_received_paise) filter (where paid_on between p_from_date and p_to_date), 0)::bigint,
    coalesce(sum(credit_added_paise) filter (where paid_on between p_from_date and p_to_date), 0)::bigint
      - coalesce(sum(credit_added_paise) filter (where status = 'cancelled' and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date), 0)::bigint,
    coalesce(sum(credit_used_paise) filter (where paid_on between p_from_date and p_to_date), 0)::bigint
      - coalesce(sum(credit_used_paise) filter (where status = 'cancelled' and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date), 0)::bigint,
    coalesce(sum(total_received_paise) filter (where status = 'cancelled' and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date), 0)::bigint
  into v_gross, v_unalloc_credit, v_credit_used, v_reversals
  from public.payments
  where institute_id = p_institute_id and (paid_on between p_from_date and p_to_date
    or (status = 'cancelled' and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date));

  select coalesce(sum(amount_paise), 0)::bigint,
    coalesce(sum(amount_paise) filter (where refund_kind = 'credit_refund'), 0)::bigint
  into v_refunds, v_credit_refunds
  from public.payment_refunds
  where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date;

  if p_group_by = 'day' then
    v_attribution := 'transaction_event: payments.paid_on, reversals by reversed_at (IST), refunds by refunded_on';
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', d.dt, 'label', d.dt::text,
      'gross_collection_paise', d.gross, 'receipt_count', d.cnt,
      'reversals_paise', d.rev, 'reversal_count', d.rcnt,
      'refunds_paise', d.rfd,
      'net_collection_paise', d.gross - d.rev - d.rfd
    ) order by d.dt asc), '[]'::jsonb)
    into v_rows
    from (
      select
        coalesce(p.dt, rv.dt, r.dt) as dt,
        coalesce(p.gross, 0)::bigint as gross,
        coalesce(p.cnt, 0)::bigint as cnt,
        coalesce(rv.rev, 0)::bigint as rev,
        coalesce(rv.rcnt, 0)::bigint as rcnt,
        coalesce(r.rfd, 0)::bigint as rfd
      from (
        select paid_on as dt, sum(total_received_paise)::bigint as gross, count(*)::bigint as cnt
        from public.payments
        where institute_id = p_institute_id and paid_on between p_from_date and p_to_date
        group by paid_on
      ) p
      full outer join (
        select (reversed_at at time zone 'Asia/Kolkata')::date as dt,
               sum(total_received_paise)::bigint as rev, count(*)::bigint as rcnt
        from public.payments
        where institute_id = p_institute_id and status = 'cancelled'
          and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
        group by (reversed_at at time zone 'Asia/Kolkata')::date
      ) rv on rv.dt = p.dt
      full outer join (
        select refunded_on as dt, sum(amount_paise)::bigint as rfd
        from public.payment_refunds
        where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date
        group by refunded_on
      ) r on r.dt = coalesce(p.dt, rv.dt)
    ) d;
  elsif p_group_by = 'month' then
    v_attribution := 'transaction_event: YYYY-MM of paid_on, reversed_at (IST), and refunded_on';
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', m.ym, 'label', m.ym,
      'gross_collection_paise', m.gross, 'receipt_count', m.cnt,
      'reversals_paise', m.rev, 'reversal_count', m.rcnt,
      'refunds_paise', m.rfd,
      'net_collection_paise', m.gross - m.rev - m.rfd
    ) order by m.ym asc), '[]'::jsonb)
    into v_rows
    from (
      select
        coalesce(p.ym, rv.ym, r.ym) as ym,
        coalesce(p.gross, 0)::bigint as gross,
        coalesce(p.cnt, 0)::bigint as cnt,
        coalesce(rv.rev, 0)::bigint as rev,
        coalesce(rv.rcnt, 0)::bigint as rcnt,
        coalesce(r.rfd, 0)::bigint as rfd
      from (
        select to_char(paid_on, 'YYYY-MM') as ym, sum(total_received_paise)::bigint as gross, count(*)::bigint as cnt
        from public.payments
        where institute_id = p_institute_id and paid_on between p_from_date and p_to_date
        group by to_char(paid_on, 'YYYY-MM')
      ) p
      full outer join (
        select to_char((reversed_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM') as ym,
               sum(total_received_paise)::bigint as rev, count(*)::bigint as rcnt
        from public.payments
        where institute_id = p_institute_id and status = 'cancelled'
          and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
        group by to_char((reversed_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM')
      ) rv on rv.ym = p.ym
      full outer join (
        select to_char(refunded_on, 'YYYY-MM') as ym, sum(amount_paise)::bigint as rfd
        from public.payment_refunds
        where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date
        group by to_char(refunded_on, 'YYYY-MM')
      ) r on r.ym = coalesce(p.ym, rv.ym)
    ) m;
  elsif p_group_by = 'class' then
    v_attribution := 'transaction_event: historical fee_charges.class_id at charge issuance';
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', x.class_id, 'label', x.class_name,
      'allocated_principal_paise', x.prin - x.rprin - x.rfprin,
      'allocated_late_fee_paise', x.lf - x.rlf,
      'gross_allocated_paise', x.prin + x.lf,
      'reversed_allocated_paise', x.rprin + x.rlf,
      'refunded_allocated_paise', x.rfprin,
      'allocated_total_paise', (x.prin + x.lf) - (x.rprin + x.rlf) - x.rfprin,
      'advance_discount_paise', x.adv_d - x.radv_d - x.rfadv_d
    ) order by ((x.prin + x.lf) - (x.rprin + x.rlf) - x.rfprin) desc, x.class_name asc, x.class_id asc), '[]'::jsonb)
    into v_rows
    from (
      select
        c.class_id, cl.name as class_name,
        coalesce(sum(g.prin), 0)::bigint as prin, coalesce(sum(g.lf), 0)::bigint as lf, coalesce(sum(g.adv_d), 0)::bigint as adv_d,
        coalesce(sum(g.rprin), 0)::bigint as rprin, coalesce(sum(g.rlf), 0)::bigint as rlf, coalesce(sum(g.radv_d), 0)::bigint as radv_d,
        coalesce(sum(g.rfprin), 0)::bigint as rfprin, coalesce(sum(g.rfadv_d), 0)::bigint as rfadv_d
      from (
        select a.charge_id, a.principal_paise as prin, a.late_fee_paise as lf, a.advance_discount_paise as adv_d,
               0::bigint as rprin, 0::bigint as rlf, 0::bigint as radv_d, 0::bigint as rfprin, 0::bigint as rfadv_d
        from public.payment_allocations a
        join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
        where a.institute_id = p_institute_id and p.paid_on between p_from_date and p_to_date
        union all
        select a.charge_id, 0, 0, 0, a.principal_paise, a.late_fee_paise, a.advance_discount_paise, 0, 0
        from public.payment_allocations a
        join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
        where a.institute_id = p_institute_id and p.status = 'cancelled'
          and (p.reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
        union all
        select ri.charge_id, 0, 0, 0, 0, 0, 0, ri.refund_principal_paise, ri.discount_clawback_paise
        from public.payment_refund_items ri
        join public.payment_refunds rf on rf.institute_id = ri.institute_id and rf.id = ri.refund_id
        where ri.institute_id = p_institute_id and rf.refunded_on between p_from_date and p_to_date
      ) g
      join public.fee_charges c on c.institute_id = p_institute_id and c.id = g.charge_id
      join public.classes cl on cl.institute_id = c.institute_id and cl.id = c.class_id
      group by c.class_id, cl.name
    ) x;
  elsif p_group_by = 'batch' then
    v_attribution := 'transaction_event: historical fee_charges.batch_id at charge issuance';
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', x.batch_id, 'label', x.class_name || ' — ' || x.batch_name,
      'class_id', x.class_id, 'class_name', x.class_name, 'batch_name', x.batch_name,
      'allocated_principal_paise', x.prin - x.rprin - x.rfprin,
      'allocated_late_fee_paise', x.lf - x.rlf,
      'gross_allocated_paise', x.prin + x.lf,
      'reversed_allocated_paise', x.rprin + x.rlf,
      'refunded_allocated_paise', x.rfprin,
      'allocated_total_paise', (x.prin + x.lf) - (x.rprin + x.rlf) - x.rfprin,
      'advance_discount_paise', x.adv_d - x.radv_d - x.rfadv_d
    ) order by ((x.prin + x.lf) - (x.rprin + x.rlf) - x.rfprin) desc, x.batch_name asc, x.batch_id asc), '[]'::jsonb)
    into v_rows
    from (
      select
        c.batch_id, c.class_id, cl.name as class_name, b.name as batch_name,
        coalesce(sum(g.prin), 0)::bigint as prin, coalesce(sum(g.lf), 0)::bigint as lf, coalesce(sum(g.adv_d), 0)::bigint as adv_d,
        coalesce(sum(g.rprin), 0)::bigint as rprin, coalesce(sum(g.rlf), 0)::bigint as rlf, coalesce(sum(g.radv_d), 0)::bigint as radv_d,
        coalesce(sum(g.rfprin), 0)::bigint as rfprin, coalesce(sum(g.rfadv_d), 0)::bigint as rfadv_d
      from (
        select a.charge_id, a.principal_paise as prin, a.late_fee_paise as lf, a.advance_discount_paise as adv_d,
               0::bigint as rprin, 0::bigint as rlf, 0::bigint as radv_d, 0::bigint as rfprin, 0::bigint as rfadv_d
        from public.payment_allocations a
        join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
        where a.institute_id = p_institute_id and p.paid_on between p_from_date and p_to_date
        union all
        select a.charge_id, 0, 0, 0, a.principal_paise, a.late_fee_paise, a.advance_discount_paise, 0, 0
        from public.payment_allocations a
        join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
        where a.institute_id = p_institute_id and p.status = 'cancelled'
          and (p.reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
        union all
        select ri.charge_id, 0, 0, 0, 0, 0, 0, ri.refund_principal_paise, ri.discount_clawback_paise
        from public.payment_refund_items ri
        join public.payment_refunds rf on rf.institute_id = ri.institute_id and rf.id = ri.refund_id
        where ri.institute_id = p_institute_id and rf.refunded_on between p_from_date and p_to_date
      ) g
      join public.fee_charges c on c.institute_id = p_institute_id and c.id = g.charge_id
      join public.batches b on b.institute_id = c.institute_id and b.id = c.batch_id
      join public.classes cl on cl.institute_id = c.institute_id and cl.id = c.class_id
      group by c.batch_id, c.class_id, cl.name, b.name
    ) x;
  elsif p_group_by = 'accountant' then
    -- Credit refunds have no source receipt. Attribute the outflow to the approving operator.
    v_attribution := 'Receipts and cancellations by original collector, refunds by approving operator';
    with events as (
      select collected_by as actor, collector_name as label, paid_at as ts, id,
        total_received_paise as gross, 0::bigint as rev, 0::bigint as rfd,
        credit_used_paise as used, credit_added_paise as added, 1 as receipts, 0 as cancellations
      from public.payments where institute_id = p_institute_id and paid_on between p_from_date and p_to_date
      union all
      select collected_by, collector_name, paid_at, id, 0, total_received_paise, 0,
        -credit_used_paise, -credit_added_paise, 0, 1
      from public.payments where institute_id = p_institute_id and status = 'cancelled'
        and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
      union all
      select approved_by, null, created_at, id, 0, 0, amount_paise, 0, 0, 0, 0
      from public.payment_refunds where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date
    ), grouped as (
      select actor, coalesce((array_agg(label order by ts desc, id desc) filter (where label is not null))[1],
               'Refund approver') as label,
        sum(gross) as gross, sum(rev) as rev, sum(rfd) as rfd, sum(gross - rev - rfd) as net,
        sum(used) as used, sum(added) as added, sum(receipts) as receipts, sum(cancellations) as cancellations
      from events group by actor
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', actor, 'label', label, 'gross_collection_paise', gross, 'receipt_count', receipts,
      'reversals_paise', rev, 'reversal_count', cancellations, 'refunds_paise', rfd,
      'net_collection_paise', net, 'credit_applied_paise', used, 'credit_added_paise', added
    ) order by net desc, label, actor), '[]'::jsonb) into v_rows from grouped;

  elsif p_group_by = 'method' then
    v_attribution := 'transaction_event: payment_splits by paid_on, reversals by reversed_at (IST), refunds by refunded_on';
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', x.method, 'label', x.method,
      'gross_paise', x.gross, 'reversals_paise', x.rev, 'refunds_paise', x.rfd,
      'net_paise', x.gross - x.rev - x.rfd,
      'amount_paise', x.gross - x.rev - x.rfd,
      'split_count', x.cnt
    ) order by (x.gross - x.rev - x.rfd) desc, x.method asc), '[]'::jsonb)
    into v_rows
    from (
      select
        coalesce(sp.method, rf.method) as method,
        coalesce(sp.gross, 0)::bigint as gross,
        coalesce(sp.rev, 0)::bigint as rev,
        coalesce(rf.rfd, 0)::bigint as rfd,
        coalesce(sp.cnt, 0)::bigint as cnt
      from (
        select
          s.method,
          coalesce(sum(s.amount_paise) filter (where p.paid_on between p_from_date and p_to_date), 0)::bigint as gross,
          coalesce(sum(s.amount_paise) filter (where p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date), 0)::bigint as rev,
          coalesce(count(*) filter (where p.paid_on between p_from_date and p_to_date), 0)::bigint as cnt
        from public.payment_splits s
        join public.payments p on p.institute_id = s.institute_id and p.id = s.payment_id
        where s.institute_id = p_institute_id
          and (p.paid_on between p_from_date and p_to_date
               or (p.status = 'cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date))
        group by s.method
      ) sp
      full outer join (
        select method, sum(amount_paise)::bigint as rfd
        from public.payment_refunds
        where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date
        group by method
      ) rf on rf.method = sp.method
    ) x;
  else
    v_attribution := 'transaction_event summary across paid_on / reversed_at (IST) / refunded_on';
  end if;

  return jsonb_build_object(
    'from_date', p_from_date,
    'to_date', p_to_date,
    'group_by', p_group_by,
    'reporting_model', 'transaction_event',
    'attribution_rule', v_attribution,
    'gross_collection_paise', v_gross,
    'unallocated_credit_added_paise', v_unalloc_credit,
    'credit_used_offset_paise', v_credit_used,
    'credit_refunds_paise', v_credit_refunds,
    'refunds_paise', v_refunds,
    'reversals_paise', v_reversals,
    'net_collection_paise', v_gross - v_reversals - v_refunds,
    'rows', v_rows
  );
end $$;

-- ---------------------------------------------------------------------------
-- 7. Outstanding & Overdue Report RPC (excludes upcoming from overdue!)
-- ---------------------------------------------------------------------------
create function public.get_outstanding_overdue_report(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_group_by text default 'class',      -- 'class' | 'batch' | 'student_status' | 'period'
  p_active_filter text default 'all'    -- 'all' | 'active' | 'inactive'
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_totals jsonb;
  v_rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_group_by is null or p_group_by not in ('class', 'batch', 'student_status', 'period') then
    raise exception 'Invalid group_by' using errcode = '22023';
  end if;
  if p_active_filter is null or p_active_filter not in ('all', 'active', 'inactive') then
    raise exception 'Invalid active filter' using errcode = '22023';
  end if;

  with ch as (
    select c.*, s.active as student_active
    from fee_private.report_charge_balances(p_institute_id, v_today) c
    join public.students s on s.institute_id = p_institute_id and s.id = c.student_id
    where p_active_filter = 'all'
       or (p_active_filter = 'active' and s.active)
       or (p_active_filter = 'inactive' and not s.active)
  )
  select jsonb_build_object(
    'overdue_paise', coalesce(sum(total_balance_paise) filter (where is_overdue), 0)::bigint,
    'current_due_paise', coalesce(sum(total_balance_paise) filter (where not is_future and not is_overdue), 0)::bigint,
    'current_outstanding_paise', coalesce(sum(total_balance_paise) filter (where not is_future), 0)::bigint,
    'upcoming_excluded_paise', coalesce(sum(total_balance_paise) filter (where is_future), 0)::bigint,
    'student_count', coalesce(count(distinct student_id) filter (where not is_future and total_balance_paise > 0), 0)::bigint
  ) into v_totals
  from ch;

  if p_group_by = 'class' then
    with ch as (
      select c.*, cl.name as class_name
      from fee_private.report_charge_balances(p_institute_id, v_today) c
      join public.students s on s.institute_id = p_institute_id and s.id = c.student_id
      join public.classes cl on cl.institute_id = p_institute_id and cl.id = c.class_id
      where p_active_filter = 'all' or (p_active_filter = 'active' and s.active) or (p_active_filter = 'inactive' and not s.active)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', class_id, 'label', class_name,
      'overdue_paise', ov, 'current_due_paise', cur, 'current_outstanding_paise', ov + cur,
      'upcoming_excluded_paise', upc, 'student_count', sc
    ) order by (ov + cur) desc, class_name asc, class_id asc), '[]'::jsonb)
    into v_rows
    from (
      select class_id, class_name,
             coalesce(sum(total_balance_paise) filter (where is_overdue), 0)::bigint as ov,
             coalesce(sum(total_balance_paise) filter (where not is_future and not is_overdue), 0)::bigint as cur,
             coalesce(sum(total_balance_paise) filter (where is_future), 0)::bigint as upc,
             coalesce(count(distinct student_id) filter (where not is_future and total_balance_paise > 0), 0)::bigint as sc
      from ch group by class_id, class_name
    ) g;
  elsif p_group_by = 'batch' then
    with ch as (
      select c.*, cl.name as class_name, b.name as batch_name
      from fee_private.report_charge_balances(p_institute_id, v_today) c
      join public.students s on s.institute_id = p_institute_id and s.id = c.student_id
      join public.batches b on b.institute_id = p_institute_id and b.id = c.batch_id
      join public.classes cl on cl.institute_id = p_institute_id and cl.id = c.class_id
      where p_active_filter = 'all' or (p_active_filter = 'active' and s.active) or (p_active_filter = 'inactive' and not s.active)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', batch_id, 'label', class_name || ' — ' || batch_name,
      'overdue_paise', ov, 'current_due_paise', cur, 'current_outstanding_paise', ov + cur,
      'upcoming_excluded_paise', upc, 'student_count', sc
    ) order by (ov + cur) desc, batch_name asc, batch_id asc), '[]'::jsonb)
    into v_rows
    from (
      select batch_id, class_name, batch_name,
             coalesce(sum(total_balance_paise) filter (where is_overdue), 0)::bigint as ov,
             coalesce(sum(total_balance_paise) filter (where not is_future and not is_overdue), 0)::bigint as cur,
             coalesce(sum(total_balance_paise) filter (where is_future), 0)::bigint as upc,
             coalesce(count(distinct student_id) filter (where not is_future and total_balance_paise > 0), 0)::bigint as sc
      from ch group by batch_id, class_name, batch_name
    ) g;
  elsif p_group_by = 'student_status' then
    with ch as (
      select c.*, s.active as student_active
      from fee_private.report_charge_balances(p_institute_id, v_today) c
      join public.students s on s.institute_id = p_institute_id and s.id = c.student_id
      where p_active_filter = 'all' or (p_active_filter = 'active' and s.active) or (p_active_filter = 'inactive' and not s.active)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', case when student_active then 'active' else 'inactive' end,
      'label', case when student_active then 'Active students' else 'Inactive students' end,
      'overdue_paise', ov, 'current_due_paise', cur, 'current_outstanding_paise', ov + cur,
      'upcoming_excluded_paise', upc, 'student_count', sc
    ) order by student_active desc), '[]'::jsonb)
    into v_rows
    from (
      select student_active,
             coalesce(sum(total_balance_paise) filter (where is_overdue), 0)::bigint as ov,
             coalesce(sum(total_balance_paise) filter (where not is_future and not is_overdue), 0)::bigint as cur,
             coalesce(sum(total_balance_paise) filter (where is_future), 0)::bigint as upc,
             coalesce(count(distinct student_id) filter (where not is_future and total_balance_paise > 0), 0)::bigint as sc
      from ch group by student_active
    ) g;
  else
    with ch as (
      select c.*
      from fee_private.report_charge_balances(p_institute_id, v_today) c
      join public.students s on s.institute_id = p_institute_id and s.id = c.student_id
      where p_active_filter = 'all' or (p_active_filter = 'active' and s.active) or (p_active_filter = 'inactive' and not s.active)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'key', period_month, 'label', period_month,
      'overdue_paise', ov, 'current_due_paise', cur, 'current_outstanding_paise', ov + cur,
      'upcoming_excluded_paise', upc, 'student_count', sc
    ) order by period_month asc), '[]'::jsonb)
    into v_rows
    from (
      select period_month,
             coalesce(sum(total_balance_paise) filter (where is_overdue), 0)::bigint as ov,
             coalesce(sum(total_balance_paise) filter (where not is_future and not is_overdue), 0)::bigint as cur,
             coalesce(sum(total_balance_paise) filter (where is_future), 0)::bigint as upc,
             coalesce(count(distinct student_id) filter (where not is_future and total_balance_paise > 0), 0)::bigint as sc
      from ch group by period_month
    ) g;
  end if;

  return jsonb_build_object(
    'as_of_date', v_today,
    'group_by', p_group_by,
    'active_filter', p_active_filter,
    'totals', v_totals,
    'rows', v_rows
  );
end $$;

-- ---------------------------------------------------------------------------
-- 8. Discounts & Waivers Report RPC (internal reasons strictly Admin-only!)
-- ---------------------------------------------------------------------------
create function public.get_concessions_report(
  p_institute_id uuid,
  p_from_date date default null,
  p_to_date date default null,
  p_as_of_date date default null,
  p_limit integer default 50,
  p_after jsonb default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_next jsonb;
  v_cursor_at timestamptz := (p_after->>'at')::timestamptz;
  v_cursor_id uuid := (p_after->>'id')::uuid;
  v_cursor_kind text := p_after->>'kind';
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_d_from date := coalesce(p_from_date, date '2000-01-01');
  v_d_to date := coalesce(p_to_date, date '2199-12-31');
  v_is_admin boolean;
  v_disc_total bigint := 0;
  v_adv_disc bigint := 0;
  v_waiv_p bigint := 0;
  v_waiv_lf bigint := 0;
  v_waivers jsonb := '[]'::jsonb;
  v_late_waivers jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if v_d_to < v_d_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if p_after is not null and (v_cursor_at is null or v_cursor_id is null or
      v_cursor_kind is null or v_cursor_kind not in ('first','second')) then
    raise exception 'Invalid detail cursor' using errcode='22023';
  end if;
  v_is_admin := fee_private.member(p_institute_id, true);

  select coalesce(sum(discount_paise), 0)::bigint into v_disc_total
  from public.fee_charges
  where institute_id = p_institute_id and due_date between v_d_from and v_d_to;

  -- Attribute advance discounts by the same charge due_date range as fee_charges.discount_paise
  -- so concession_discounts_paise + advance_discounts_paise always equals total_discounts_paise.
  select greatest(0::bigint,
    coalesce((
      select sum(a.advance_discount_paise)::bigint
      from public.payment_allocations a
      join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
      join public.fee_charges c on c.institute_id = a.institute_id and c.id = a.charge_id
      where a.institute_id = p_institute_id and p.status = 'completed' and c.due_date between v_d_from and v_d_to
    ), 0::bigint)
    - coalesce((
      select sum(ri.discount_clawback_paise)::bigint
      from public.payment_refund_items ri
      join public.fee_charges c on c.institute_id = ri.institute_id and c.id = ri.charge_id
      where ri.institute_id = p_institute_id and c.due_date between v_d_from and v_d_to
    ), 0::bigint)
  ) into v_adv_disc;

  select coalesce(sum(amount_paise),0) into v_waiv_p from public.fee_waivers
  where institute_id=p_institute_id and (created_at at time zone 'Asia/Kolkata')::date between v_d_from and v_d_to;
  select coalesce(sum(amount_paise),0) into v_waiv_lf from public.late_fee_waivers
  where institute_id=p_institute_id and (created_at at time zone 'Asia/Kolkata')::date between v_d_from and v_d_to;

  -- Share one bounded cursor across the two detail arrays. Totals always cover the full range.
  with details as (
    select w.created_at as ts, w.id, 'first' as kind,
      jsonb_build_object(
        'id', w.id, 'charge_id', w.charge_id, 'student_id', w.student_id, 'student_name', s.name,
      'period_month', w.period_month, 'kind', w.kind, 'amount_paise', w.amount_paise,
      'parent_label', w.parent_label,
      'reason_code', case when v_is_admin then w.reason_code else null end,
      'internal_reason_note', case when v_is_admin then w.internal_reason_note else null end,
      'created_at', w.created_at
      ) as item
    from public.fee_waivers w
    join public.students s on s.institute_id=w.institute_id and s.id=w.student_id
    where w.institute_id=p_institute_id and (w.created_at at time zone 'Asia/Kolkata')::date between v_d_from and v_d_to
    union all
    select lw.created_at as ts, lw.id, 'second' as kind,
      jsonb_build_object(
        'id', lw.id, 'charge_id', lw.charge_id, 'student_id', lw.student_id, 'student_name', s.name,
      'assessed_late_paise', lw.assessed_late_paise, 'amount_paise', lw.amount_paise,
      'parent_label', lw.parent_label,
      'internal_reason_note', case when v_is_admin then lw.internal_reason_note else null end,
      'created_at', lw.created_at
      ) as item
    from public.late_fee_waivers lw
    join public.students s on s.institute_id=lw.institute_id and s.id=lw.student_id
    where lw.institute_id=p_institute_id and (lw.created_at at time zone 'Asia/Kolkata')::date between v_d_from and v_d_to
  ), page as (
    select *, row_number() over (order by ts desc, id desc, kind desc) as rn from details
    where p_after is null or (ts,id,kind) < (v_cursor_at,v_cursor_id,v_cursor_kind)
    order by ts desc, id desc, kind desc limit v_lim+1
  )
  select coalesce(jsonb_agg(item order by rn) filter(where kind='first' and rn<=v_lim),'[]'),
         coalesce(jsonb_agg(item order by rn) filter(where kind='second' and rn<=v_lim),'[]'),
         case when count(*)>v_lim then
           (select jsonb_build_object('at',ts,'id',id,'kind',kind) from page where rn=v_lim) end
  into v_waivers, v_late_waivers, v_next from page;

  return jsonb_build_object(
    'next_cursor', v_next, 'has_more', v_next is not null,
    'from_date', v_d_from,
    'to_date', v_d_to,
    'redacted', not v_is_admin,
    'total_discounts_paise', v_disc_total,
    'advance_discounts_paise', v_adv_disc,
    'concession_discounts_paise', greatest(0::bigint, v_disc_total - v_adv_disc),
    'principal_waivers_paise', v_waiv_p,
    'late_fee_waivers_paise', v_waiv_lf,
    'combined_concessions_paise', v_disc_total + v_waiv_p + v_waiv_lf,
    'waivers', v_waivers,
    'late_fee_waivers', v_late_waivers
  );
end $$;

-- ---------------------------------------------------------------------------
-- 9. Refunds & Cancellations Report RPC (internal notes Admin-only)
-- ---------------------------------------------------------------------------
create function public.get_refunds_reversals_report(
  p_institute_id uuid,
  p_from_date date,
  p_to_date date,
  p_limit integer default 50,
  p_after jsonb default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_next jsonb;
  v_cursor_at timestamptz := (p_after->>'at')::timestamptz;
  v_cursor_id uuid := (p_after->>'id')::uuid;
  v_cursor_kind text := p_after->>'kind';
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_is_admin boolean;
  v_cr_ref bigint := 0;
  v_adv_ref bigint := 0;
  v_clawback bigint := 0;
  v_rev_total bigint := 0;
  v_refunds jsonb := '[]'::jsonb;
  v_reversals jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  if p_after is not null and (v_cursor_at is null or v_cursor_id is null or
      v_cursor_kind is null or v_cursor_kind not in ('first','second')) then
    raise exception 'Invalid detail cursor' using errcode='22023';
  end if;
  v_is_admin := fee_private.member(p_institute_id, true);

  select
    coalesce(sum(amount_paise) filter (where refund_kind = 'credit_refund'), 0)::bigint,
    coalesce(sum(amount_paise) filter (where refund_kind = 'advance_payment_refund'), 0)::bigint,
    coalesce(sum(advance_discount_clawback_paise), 0)::bigint
  into v_cr_ref, v_adv_ref, v_clawback
  from public.payment_refunds
  where institute_id = p_institute_id and refunded_on between p_from_date and p_to_date;

  select coalesce(sum(total_received_paise), 0)::bigint into v_rev_total
  from public.payments
  where institute_id = p_institute_id and status = 'cancelled'
    and (reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date;

  -- Share one bounded cursor across the two detail arrays. Totals always cover the full range.
  with details as (
    select r.created_at as ts, r.id, 'first' as kind,
      jsonb_build_object(
        'id', r.id, 'refund_no', r.refund_no, 'refund_kind', r.refund_kind,
    'student_id', r.student_id, 'student_name', s.name, 'student_code', s.student_id,
    'refunded_on', r.refunded_on, 'amount_paise', r.amount_paise,
    'advance_discount_clawback_paise', r.advance_discount_clawback_paise,
    'method', r.method, 'reference', case when v_is_admin then r.reference end, 'parent_label', r.parent_label,
    'reason', case when v_is_admin then r.reason else null end,
    'created_at', r.created_at
      ) as item
    from public.payment_refunds r
    join public.students s on s.institute_id=r.institute_id and s.id=r.student_id
    where r.institute_id=p_institute_id and r.refunded_on between p_from_date and p_to_date
    union all
    select p.reversed_at as ts, p.id, 'second' as kind,
      jsonb_build_object(
        'id', p.id, 'receipt_no', p.receipt_no,
    'student_id', p.student_id, 'student_name', s.name, 'student_code', s.student_id,
    'paid_on', p.paid_on, 'reversed_at', p.reversed_at,
    'original_amount_paise', p.total_received_paise, 'effective_received_paise', 0,
    'reversal_reason_code', case when v_is_admin then p.reversal_reason_code end,
    'reversal_parent_label', p.reversal_parent_label,
    'reversal_reason', case when v_is_admin then p.reversal_reason else null end
      ) as item
    from public.payments p
    join public.students s on s.institute_id=p.institute_id and s.id=p.student_id
    where p.institute_id=p_institute_id and p.status='cancelled' and (p.reversed_at at time zone 'Asia/Kolkata')::date between p_from_date and p_to_date
  ), page as (
    select *, row_number() over (order by ts desc, id desc, kind desc) as rn from details
    where p_after is null or (ts,id,kind) < (v_cursor_at,v_cursor_id,v_cursor_kind)
    order by ts desc, id desc, kind desc limit v_lim+1
  )
  select coalesce(jsonb_agg(item order by rn) filter(where kind='first' and rn<=v_lim),'[]'),
         coalesce(jsonb_agg(item order by rn) filter(where kind='second' and rn<=v_lim),'[]'),
         case when count(*)>v_lim then
           (select jsonb_build_object('at',ts,'id',id,'kind',kind) from page where rn=v_lim) end
  into v_refunds, v_reversals, v_next from page;

  return jsonb_build_object(
    'next_cursor', v_next, 'has_more', v_next is not null,
    'from_date', p_from_date,
    'to_date', p_to_date,
    'redacted', not v_is_admin,
    'credit_refunds_paise', v_cr_ref,
    'advance_refunds_paise', v_adv_ref,
    'total_refunds_paise', v_cr_ref + v_adv_ref,
    'advance_discount_clawback_paise', v_clawback,
    'reversals_original_paise', v_rev_total,
    'refunds', v_refunds,
    'reversals', v_reversals
  );
end $$;

-- ---------------------------------------------------------------------------
-- 10. Advance Credit Report RPC (separates unallocated credit vs future paid!)
-- ---------------------------------------------------------------------------
create function public.get_advance_credit_report(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_limit integer default 50,
  p_after_student_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_cur_ym text := to_char(v_today, 'YYYY-MM');
  v_totals jsonb;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_id uuid;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  with cred as (
    select student_id, greatest(0::bigint, coalesce(sum(signed_delta_paise), 0))::bigint as unalloc
    from public.student_credit_ledger
    where institute_id = p_institute_id
    group by student_id
  ),
  fut as (
    select student_id, coalesce(sum(paid_principal_paise + paid_late_paise), 0)::bigint as fut_paid
    from public.fee_charges
    where institute_id = p_institute_id and period_month > v_cur_ym
    group by student_id
  ),
  combined as (
    select
      s.id as student_id, s.student_id as student_code, s.name as student_name, s.active,
      coalesce(cr.unalloc, 0)::bigint as unallocated_credit_paise,
      coalesce(ft.fut_paid, 0)::bigint as future_allocated_paid_paise
    from public.students s
    left join cred cr on cr.student_id = s.id
    left join fut ft on ft.student_id = s.id
    where s.institute_id = p_institute_id
      and (coalesce(cr.unalloc, 0) > 0 or coalesce(ft.fut_paid, 0) > 0)
  ),
  paged as (
    select * from combined
    where p_after_student_id is null or student_id > p_after_student_id
    order by student_id asc
    limit v_lim + 1
  ),
  trimmed as (
    select *, row_number() over (order by student_id asc) as rn from paged
  )
  select
    jsonb_build_object(
      'student_count', coalesce((select count(*) from combined), 0)::bigint,
      'unallocated_credit_paise', coalesce((select sum(unallocated_credit_paise) from combined), 0)::bigint,
      'future_allocated_paid_paise', coalesce((select sum(future_allocated_paid_paise) from combined), 0)::bigint,
      'combined_advance_and_credit_paise', coalesce((select sum(unallocated_credit_paise + future_allocated_paid_paise) from combined), 0)::bigint
    ),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'student_id', t.student_id, 'student_code', t.student_code, 'student_name', t.student_name,
        'active', t.active, 'unallocated_credit_paise', t.unallocated_credit_paise,
        'future_allocated_paid_paise', t.future_allocated_paid_paise
      ) order by t.student_id asc)
      from trimmed t where t.rn <= v_lim
    ), '[]'::jsonb),
    coalesce((select count(*) > v_lim from paged), false),
    (select t.student_id from trimmed t where t.rn = v_lim)
  into v_totals, v_items, v_has_more, v_next_id;

  return jsonb_build_object(
    'as_of_date', v_today,
    'totals', v_totals,
    'items', v_items,
    'has_more', v_has_more,
    'next_after_student_id', case when v_has_more then v_next_id else null end
  );
end $$;

-- ---------------------------------------------------------------------------
-- 11. Parent-Safe Pending Reminders Batch RPC (no auto-send, excludes future
--     dues, settled students & confidential notes!)
-- ---------------------------------------------------------------------------
create function public.get_pending_reminders_batch(
  p_institute_id uuid,
  p_as_of_date date default null,
  p_class_id uuid default null,
  p_batch_id uuid default null,
  p_active_filter text default 'active',
  p_overdue_only boolean default false,
  p_after_student_id uuid default null,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_inst_name text;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_id uuid;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_active_filter is null or p_active_filter not in ('all', 'active', 'inactive') then
    raise exception 'Invalid active filter' using errcode = '22023';
  end if;

  select coalesce(rp.display_name, i.name) into v_inst_name
  from public.institutes i
  left join public.institute_receipt_profiles rp on rp.institute_id = i.id
  where i.id = p_institute_id;

  with ch as (select * from fee_private.report_charge_balances(p_institute_id, v_today)),
       cred as (
         select student_id, greatest(0::bigint, coalesce(sum(signed_delta_paise), 0))::bigint as bal
         from public.student_credit_ledger
         where institute_id = p_institute_id
         group by student_id
       ),
       eligible as (
         select
           s.id as student_id, s.student_id as student_code, s.name as student_name,
           s.mobile, s.whatsapp_same, s.whatsapp_mobile,
           b.class_id, s.batch_id,
           coalesce(sum(ch.total_balance_paise) filter (where ch.is_overdue), 0)::bigint as overdue_paise,
           coalesce(sum(ch.total_balance_paise) filter (where not ch.is_future and not ch.is_overdue), 0)::bigint as cur_due_paise,
           coalesce(sum(ch.total_balance_paise) filter (where ch.is_future), 0)::bigint as upcoming_paise,
           coalesce(cr.bal, 0)::bigint as credit_paise,
           coalesce(jsonb_agg(distinct ch.period_month order by ch.period_month) filter (where not ch.is_future and ch.total_balance_paise > 0), '[]'::jsonb) as periods
         from public.students s
         join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
         left join ch on ch.student_id = s.id
         left join cred cr on cr.student_id = s.id
         where s.institute_id = p_institute_id
           and (p_class_id is null or b.class_id = p_class_id)
           and (p_batch_id is null or s.batch_id = p_batch_id)
           and (p_active_filter = 'all' or (p_active_filter = 'active' and s.active) or (p_active_filter = 'inactive' and not s.active))
         group by s.id, s.student_id, s.name, s.mobile, s.whatsapp_same, s.whatsapp_mobile, b.class_id, s.batch_id, cr.bal
       ),
       filtered as (
         select
           e.*,
           greatest(0::bigint, e.overdue_paise + e.cur_due_paise - e.credit_paise) as payable_now_paise,
           fee_private.normalize_phone(case when e.whatsapp_same then e.mobile else e.whatsapp_mobile end) as wa_contact
         from eligible e
         where greatest(0::bigint, e.overdue_paise + e.cur_due_paise - e.credit_paise) > 0
           and (not coalesce(p_overdue_only, false) or e.overdue_paise > 0)
       ),
       paged as (
         select * from filtered
         where wa_contact ~ '^[6-9][0-9]{9}$'
           and (p_after_student_id is null or student_id > p_after_student_id)
         order by student_id asc
         limit v_lim + 1
       ),
       trimmed as (
         select *, row_number() over (order by student_id asc) as rn from paged
       )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'channel', 'whatsapp_prefill',
        'requires_review', true,
        'disclaimer', 'Opening WhatsApp does not confirm delivery.',
        'institute_name', v_inst_name,
        'student_id', t.student_id,
        'student_code', t.student_code,
        'student_name', t.student_name,
        'contact_source', case when t.whatsapp_same then 'primary_mobile' else 'whatsapp_mobile' end,
        'recipient_mobile', t.wa_contact,
        'has_contact', t.wa_contact is not null,
        'can_send_reminder', t.wa_contact is not null,
        'pending_periods', t.periods,
        'overdue_paise', t.overdue_paise,
        'current_due_paise', t.cur_due_paise,
        'current_outstanding_paise', t.overdue_paise + t.cur_due_paise,
        'credit_balance_paise', t.credit_paise,
        'payable_now_paise', t.payable_now_paise,
        'upcoming_excluded_paise', t.upcoming_paise
      ) order by t.student_id asc)
      from trimmed t where t.rn <= v_lim
    ), '[]'::jsonb),
    coalesce((select count(*) > v_lim from paged), false),
    (select t.student_id from trimmed t where t.rn = v_lim)
  into v_items, v_has_more, v_next_id;

  return jsonb_build_object(
    'as_of_date', v_today,
    'items', v_items,
    'has_more', v_has_more,
    'next_after_student_id', case when v_has_more then v_next_id else null end
  );
end $$;

-- ---------------------------------------------------------------------------
-- 12. Strict RPC privilege lock-down (authenticated only; read-only)
-- ---------------------------------------------------------------------------
revoke all on function public.get_financial_dashboard(uuid, text, date, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_pending_fees_directory(uuid, date, uuid, uuid, text, text, text, text, bigint, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_student_statement_report(uuid, uuid, date, date, boolean, date) from public, anon, authenticated, service_role;
revoke all on function public.get_collection_report(uuid, date, date, text) from public, anon, authenticated, service_role;
revoke all on function public.get_outstanding_overdue_report(uuid, date, text, text) from public, anon, authenticated, service_role;
revoke all on function public.get_concessions_report(uuid, date, date, date, integer, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.get_refunds_reversals_report(uuid, date, date, integer, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.get_advance_credit_report(uuid, date, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_pending_reminders_batch(uuid, date, uuid, uuid, text, boolean, uuid, integer) from public, anon, authenticated, service_role;

grant execute on function public.get_financial_dashboard(uuid, text, date, integer) to authenticated;
grant execute on function public.get_pending_fees_directory(uuid, date, uuid, uuid, text, text, text, text, bigint, uuid, integer) to authenticated;
grant execute on function public.get_student_statement_report(uuid, uuid, date, date, boolean, date) to authenticated;
grant execute on function public.get_collection_report(uuid, date, date, text) to authenticated;
grant execute on function public.get_outstanding_overdue_report(uuid, date, text, text) to authenticated;
grant execute on function public.get_concessions_report(uuid, date, date, date, integer, jsonb) to authenticated;
grant execute on function public.get_refunds_reversals_report(uuid, date, date, integer, jsonb) to authenticated;
grant execute on function public.get_advance_credit_report(uuid, date, integer, uuid) to authenticated;
grant execute on function public.get_pending_reminders_batch(uuid, date, uuid, uuid, text, boolean, uuid, integer) to authenticated;
