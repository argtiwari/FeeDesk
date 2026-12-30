-- Phase 06B.2 — Transactional Payment Collection, Receipts, Credits, Refunds & Financial Ledger
-- Numbered 20261230000800 to sit strictly after:
--   20261224000100_foundation.sql
--   20261224000200_admissions_and_terms.sql
--   20261224000300_onboarding.sql
--   (20261224000400_account_settings.sql reserved by pending PR #10)
--   20261226000500_classes_batches_foundation.sql
--   20261228000600_student_lifecycle.sql
--   20261229000700_fee_generation_foundation.sql
--
-- Approved design boundaries:
--   - All monetary values stored & computed strictly as integer paise (bigint). ZERO floats.
--   - Asia/Kolkata business dates & Indian financial year starting 1 April (RCP-YYYY-YY-00001).
--   - NO permanent PDF, image, or base64 receipt blob storage in PostgreSQL or Storage.
--     Only structured financial records + immutable receipt_snapshots JSONB are stored.
--   - Zero direct INSERT/UPDATE/DELETE for authenticated/anon/service_role on payment tables.
--   - Subscription limits unchanged: Free 49, Starter 250, Growth 750.
--   - Lock order (deadlock-free, consistent with 05B.1 / 04B.1 / 06B.1):
--       1. fee_private.lock_student_write (institute_subscriptions FOR UPDATE + membership check)
--       2. public.students FOR UPDATE
--       3. public.institute_billing_settings FOR SHARE
--       4. public.fee_charges FOR UPDATE (ordered by id ASC)
--       5. public.payments FOR UPDATE (ordered by id ASC)
--       6. fee_private.receipt_numbers / fee_private.refund_numbers FOR UPDATE

-- ---------------------------------------------------------------------------
-- 1. Preflight guards (fail loudly on incompatible financial data)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.fee_charges
    where original_paise < 0
       or discount_paise < 0
       or waiver_paise < 0
       or discount_paise + waiver_paise > original_paise
       or paid_principal_paise < 0
       or paid_principal_paise > original_paise - discount_paise - waiver_paise
       or paid_late_paise < 0
       or (assessed_late_paise is null and (paid_late_paise > 0 or late_fee_waived_paise > 0))
       or (assessed_late_paise is not null and paid_late_paise + late_fee_waived_paise > assessed_late_paise)
  ) then
    raise exception 'Preflight failed: existing fee_charges contain invariant anomalies';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Extend fee_private.financial_idempotency_requests allowed operations
-- ---------------------------------------------------------------------------
do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'fee_private.financial_idempotency_requests'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%operation%';
  if v_con is not null then
    execute format('alter table fee_private.financial_idempotency_requests drop constraint %I', v_con);
  end if;
end $$;

alter table fee_private.financial_idempotency_requests
  add constraint financial_idempotency_operation_check check (operation in (
    'upsert_fee_category',
    'upsert_billing_settings',
    'set_late_fee_policy',
    'upsert_fee_rule',
    'create_student_concession',
    'set_student_concession_status',
    'create_one_time_charge',
    'execute_monthly_fee_generation',
    'grant_fee_waiver',
    'grant_late_fee_waiver',
    'upsert_institute_receipt_profile',
    'collect_payment',
    'request_payment_correction',
    'resolve_payment_correction',
    'reverse_payment',
    'approve_payment_refund'
  ));

-- ---------------------------------------------------------------------------
-- 3. Private per-institute FY receipt & refund number sequences
--    Format: RCP-2026-27-00001 / RFD-2026-27-00001 (never reused, rolls over 1 April)
-- ---------------------------------------------------------------------------
create table fee_private.receipt_numbers (
  institute_id uuid not null references public.institutes,
  financial_year text not null check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  last_number bigint not null default 0 check (last_number >= 0),
  primary key (institute_id, financial_year)
);
alter table fee_private.receipt_numbers enable row level security;
revoke all on fee_private.receipt_numbers from public, anon, authenticated, service_role;

create table fee_private.refund_numbers (
  institute_id uuid not null references public.institutes,
  financial_year text not null check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  last_number bigint not null default 0 check (last_number >= 0),
  primary key (institute_id, financial_year)
);
alter table fee_private.refund_numbers enable row level security;
revoke all on fee_private.refund_numbers from public, anon, authenticated, service_role;

create function fee_private.next_receipt_no(p_institute_id uuid, p_paid_on date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_fy text := fee_private.indian_financial_year(p_paid_on);
  v_n bigint;
begin
  insert into fee_private.receipt_numbers (institute_id, financial_year, last_number)
  values (p_institute_id, v_fy, 0)
  on conflict (institute_id, financial_year) do nothing;

  select last_number into strict v_n
  from fee_private.receipt_numbers
  where institute_id = p_institute_id and financial_year = v_fy
  for update;

  v_n := v_n + 1;
  update fee_private.receipt_numbers
  set last_number = v_n
  where institute_id = p_institute_id and financial_year = v_fy;

  return format('RCP-%s-%s', v_fy, lpad(v_n::text, greatest(5, length(v_n::text)), '0'));
end $$;

create function fee_private.next_refund_no(p_institute_id uuid, p_refunded_on date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_fy text := fee_private.indian_financial_year(p_refunded_on);
  v_n bigint;
begin
  insert into fee_private.refund_numbers (institute_id, financial_year, last_number)
  values (p_institute_id, v_fy, 0)
  on conflict (institute_id, financial_year) do nothing;

  select last_number into strict v_n
  from fee_private.refund_numbers
  where institute_id = p_institute_id and financial_year = v_fy
  for update;

  v_n := v_n + 1;
  update fee_private.refund_numbers
  set last_number = v_n
  where institute_id = p_institute_id and financial_year = v_fy;

  return format('RFD-%s-%s', v_fy, lpad(v_n::text, greatest(5, length(v_n::text)), '0'));
end $$;

revoke all on function fee_private.next_receipt_no(uuid, date) from public, anon, authenticated, service_role;
revoke all on function fee_private.next_refund_no(uuid, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Tables (strictly tenant-scoped, integer paise, NO PDF/image blobs)
-- ---------------------------------------------------------------------------

-- 4a. Optional institute display profile for receipt snapshots (no binary/data-URI blobs)
create table public.institute_receipt_profiles (
  institute_id uuid primary key references public.institutes,
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  address text check (address is null or length(btrim(address)) <= 300),
  phone text check (phone is null or length(btrim(phone)) <= 30),
  email text check (email is null or length(btrim(email)) <= 120),
  logo_ref text check (
    logo_ref is null
    or (
      length(btrim(logo_ref)) between 1 and 240
      and logo_ref !~* '^(data:|blob:)'
    )
  ),
  receipt_footer text check (receipt_footer is null or length(btrim(receipt_footer)) <= 200),
  show_powered_by boolean not null default true,
  version bigint not null default 1 check (version >= 1),
  updated_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

-- 4b. Payments (immutable financial facts; cancellation overlay stored in status/reversal fields)
create table public.payments (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  receipt_no text not null check (receipt_no ~ '^RCP-[0-9]{4}-[0-9]{2}-[0-9]{5,}$'),
  financial_year text not null check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  student_id uuid not null,
  paid_on date not null check (isfinite(paid_on)),
  paid_at timestamptz not null default clock_timestamp(),
  total_received_paise bigint not null check (total_received_paise >= 0),
  credit_used_paise bigint not null default 0 check (credit_used_paise >= 0),
  credit_added_paise bigint not null default 0 check (credit_added_paise >= 0),
  advance_discount_paise bigint not null default 0 check (advance_discount_paise >= 0),
  advance_discount_policy_snapshot jsonb not null default '{"settings_version":0,"min_months":0,"bps":0}'::jsonb
    check (jsonb_typeof(advance_discount_policy_snapshot) = 'object'),
  allocation_mode text not null check (allocation_mode in ('oldest_first', 'manual')),
  note text check (note is null or length(btrim(note)) <= 240),
  collected_by uuid not null,
  collector_name text not null check (length(btrim(collector_name)) between 1 and 120),
  status text not null default 'completed' check (status in ('completed', 'cancelled')),
  replaces_payment_id uuid,
  replaced_by_payment_id uuid,
  reversal_reason_code text check (reversal_reason_code is null or reversal_reason_code in ('wrong_amount', 'wrong_student', 'duplicate_entry', 'bounced_cheque', 'mode_correction', 'admin_correction', 'other')),
  reversal_parent_label text check (reversal_parent_label is null or length(btrim(reversal_parent_label)) between 2 and 120),
  reversal_reason text check (reversal_reason is null or length(btrim(reversal_reason)) between 2 and 240),
  reversed_by uuid,
  reversed_at timestamptz,
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  unique (institute_id, receipt_no),
  unique (institute_id, replaced_by_payment_id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, replaces_payment_id) references public.payments (institute_id, id),
  foreign key (institute_id, replaced_by_payment_id) references public.payments (institute_id, id),
  check (total_received_paise + credit_used_paise > 0),
  check (credit_added_paise <= total_received_paise),
  check ((status = 'cancelled') = (reversed_at is not null)),
  check (status <> 'cancelled' or (reversed_by is not null and reversal_reason is not null and reversal_reason_code is not null and reversal_parent_label is not null)),
  check (replaces_payment_id is null or replaces_payment_id <> id),
  check (replaced_by_payment_id is null or replaced_by_payment_id <> id)
);
create index payments_by_student_date on public.payments (institute_id, student_id, paid_at desc, id desc);
create index payments_by_institute_date on public.payments (institute_id, paid_at desc, id desc);
create index payments_dup_window on public.payments (institute_id, student_id, total_received_paise, paid_at desc)
  where status = 'completed';

-- 4c. Payment method splits (append-only)
create table public.payment_splits (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  payment_id uuid not null,
  method text not null check (method in ('Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other')),
  amount_paise bigint not null check (amount_paise > 0),
  reference text check (reference is null or length(btrim(reference)) <= 80),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, payment_id) references public.payments (institute_id, id)
);
create index payment_splits_by_payment on public.payment_splits (institute_id, payment_id, sort_order);

-- 4d. Payment charge allocations (append-only; unique charge per payment)
create table public.payment_allocations (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  payment_id uuid not null,
  charge_id uuid not null,
  student_id uuid not null,
  period_month text not null check (fee_private.valid_period_month(period_month)),
  category_code text not null,
  description text not null,
  principal_paise bigint not null default 0 check (principal_paise >= 0),
  late_fee_paise bigint not null default 0 check (late_fee_paise >= 0),
  advance_discount_paise bigint not null default 0 check (advance_discount_paise >= 0),
  assessed_late_paise bigint check (assessed_late_paise is null or assessed_late_paise >= 0),
  is_future boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  unique (institute_id, payment_id, charge_id),
  foreign key (institute_id, payment_id) references public.payments (institute_id, id),
  foreign key (institute_id, charge_id) references public.fee_charges (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  check (principal_paise + late_fee_paise > 0)
);
create index payment_allocations_by_charge on public.payment_allocations (institute_id, charge_id);
create index payment_allocations_by_payment on public.payment_allocations (institute_id, payment_id);

-- 4e. Immutable structured receipt snapshots (NO PDF/image/base64 blobs!)
create table public.receipt_snapshots (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  payment_id uuid not null,
  receipt_no text not null check (receipt_no ~ '^RCP-[0-9]{4}-[0-9]{2}-[0-9]{5,}$'),
  template_version integer not null default 1 check (template_version >= 1),
  currency text not null default 'INR' check (currency = 'INR'),
  issued_on date not null check (isfinite(issued_on)),
  issued_at timestamptz not null default clock_timestamp(),
  collector_id uuid not null,
  collector_name text not null,
  snapshot jsonb not null check (
    jsonb_typeof(snapshot) = 'object'
    and octet_length(snapshot::text) <= 65536
    and snapshot::text !~* 'data:(application/pdf|image/)'
  ),
  primary key (institute_id, id),
  unique (institute_id, payment_id),
  unique (institute_id, receipt_no),
  foreign key (institute_id, payment_id) references public.payments (institute_id, id)
);

-- 4f. Traceable student credit ledger (append-only)
create table public.student_credit_ledger (
  id bigint generated always as identity primary key,
  institute_id uuid not null references public.institutes,
  student_id uuid not null,
  movement_type text not null check (movement_type in ('created', 'applied', 'refunded', 'reversed_creation', 'reversed_application')),
  amount_paise bigint not null check (amount_paise > 0),
  signed_delta_paise bigint not null check (signed_delta_paise <> 0),
  source_payment_id uuid,
  source_refund_id uuid,
  origin_credit_entry_id bigint,
  unique (institute_id, student_id, id),
  foreign key (institute_id, student_id, origin_credit_entry_id)
    references public.student_credit_ledger (institute_id, student_id, id),
  occurred_on date not null check (isfinite(occurred_on)),
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  note text check (note is null or length(btrim(note)) <= 240),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, source_payment_id) references public.payments (institute_id, id),
  check (
    (movement_type in ('created', 'reversed_application') and signed_delta_paise = amount_paise)
    or (movement_type in ('applied', 'refunded', 'reversed_creation') and signed_delta_paise = -amount_paise)
  )
);
create index credit_ledger_by_student on public.student_credit_ledger (institute_id, student_id, occurred_at asc, id asc);

-- 4g. Authorized refunds (Admin-only, append-only)
create table public.payment_refunds (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  refund_no text not null check (refund_no ~ '^RFD-[0-9]{4}-[0-9]{2}-[0-9]{5,}$'),
  student_id uuid not null,
  refund_kind text not null check (refund_kind in ('credit_refund', 'advance_payment_refund')),
  source_payment_id uuid,
  source_charge_id uuid,
  refunded_on date not null check (isfinite(refunded_on)),
  amount_paise bigint not null check (amount_paise > 0),
  advance_discount_clawback_paise bigint not null default 0 check (advance_discount_clawback_paise >= 0),
  method text not null check (method in ('Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other')),
  reference text check (reference is null or length(btrim(reference)) <= 80),
  reason text not null check (length(btrim(reason)) between 2 and 240),
  parent_label text not null default 'Approved refund' check (length(btrim(parent_label)) between 2 and 120),
  approved_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  unique (institute_id, refund_no),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, source_payment_id) references public.payments (institute_id, id),
  foreign key (institute_id, source_charge_id) references public.fee_charges (institute_id, id),
  check (
    (refund_kind = 'credit_refund' and source_payment_id is null and source_charge_id is null)
    or (refund_kind = 'advance_payment_refund' and source_payment_id is not null and source_charge_id is not null)
  )
);
create index payment_refunds_by_student on public.payment_refunds (institute_id, student_id, created_at desc);

-- Per-charge breakdown for advance payment refunds (enables exact multi-step partial refunds).
create table public.payment_refund_items (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  refund_id uuid not null,
  charge_id uuid not null,
  refund_principal_paise bigint not null default 0 check (refund_principal_paise >= 0),
  discount_clawback_paise bigint not null default 0 check (discount_clawback_paise >= 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  unique (institute_id, refund_id, charge_id),
  foreign key (institute_id, refund_id) references public.payment_refunds (institute_id, id),
  foreign key (institute_id, charge_id) references public.fee_charges (institute_id, id),
  check (refund_principal_paise + discount_clawback_paise > 0)
);
create index payment_refund_items_by_charge on public.payment_refund_items (institute_id, charge_id);

alter table public.student_credit_ledger
  add constraint student_credit_ledger_refund_fk
  foreign key (institute_id, source_refund_id) references public.payment_refunds (institute_id, id);

-- 4h. Payment correction requests (Accountant requests; Admin resolves)
create table public.payment_correction_requests (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  payment_id uuid not null,
  receipt_no text not null,
  student_id uuid not null,
  requested_by uuid not null,
  requested_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(btrim(reason)) between 2 and 240),
  status text not null default 'pending' check (status in ('pending', 'approved_reversed', 'rejected')),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or length(btrim(resolution_note)) <= 240),
  version bigint not null default 1 check (version >= 1),
  primary key (institute_id, id),
  foreign key (institute_id, payment_id) references public.payments (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  check ((status = 'pending') = (resolved_at is null)),
  check (status = 'pending' or resolved_by is not null)
);
create unique index payment_correction_one_pending
  on public.payment_correction_requests (institute_id, payment_id)
  where status = 'pending';

-- ---------------------------------------------------------------------------
-- 5. Immutability guards, RLS & zero direct DML
-- ---------------------------------------------------------------------------
create function fee_private.guard_payment_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Payments cannot be deleted' using errcode = '42501';
  end if;
  if new.id is distinct from old.id
     or new.institute_id is distinct from old.institute_id
     or new.receipt_no is distinct from old.receipt_no
     or new.financial_year is distinct from old.financial_year
     or new.student_id is distinct from old.student_id
     or new.paid_on is distinct from old.paid_on
     or new.paid_at is distinct from old.paid_at
     or new.total_received_paise is distinct from old.total_received_paise
     or new.credit_used_paise is distinct from old.credit_used_paise
     or new.credit_added_paise is distinct from old.credit_added_paise
     or new.advance_discount_paise is distinct from old.advance_discount_paise
     or new.advance_discount_policy_snapshot is distinct from old.advance_discount_policy_snapshot
     or new.allocation_mode is distinct from old.allocation_mode
     or new.note is distinct from old.note
     or new.collected_by is distinct from old.collected_by
     or new.collector_name is distinct from old.collector_name
     or new.replaces_payment_id is distinct from old.replaces_payment_id
     or new.created_at is distinct from old.created_at
     or (old.status = 'cancelled' and
         (new.status, new.reversed_at, new.reversed_by, new.reversal_reason_code, new.reversal_reason, new.reversal_parent_label)
         is distinct from
         (old.status, old.reversed_at, old.reversed_by, old.reversal_reason_code, old.reversal_reason, old.reversal_parent_label))
     or (old.replaced_by_payment_id is not null and new.replaced_by_payment_id is distinct from old.replaced_by_payment_id) then
    raise exception 'Historical payment facts are immutable' using errcode = '23514';
  end if;
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function fee_private.guard_payment_update() from public, anon, authenticated, service_role;

create trigger payments_immutable before update or delete on public.payments
  for each row execute function fee_private.guard_payment_update();
create trigger payment_splits_append_only before update or delete on public.payment_splits
  for each row execute function fee_private.financial_append_only();
create trigger payment_allocations_append_only before update or delete on public.payment_allocations
  for each row execute function fee_private.financial_append_only();
create trigger receipt_snapshots_append_only before update or delete on public.receipt_snapshots
  for each row execute function fee_private.financial_append_only();
create trigger credit_ledger_append_only before update or delete on public.student_credit_ledger
  for each row execute function fee_private.financial_append_only();
create trigger payment_refunds_append_only before update or delete on public.payment_refunds
  for each row execute function fee_private.financial_append_only();
create trigger payment_refund_items_append_only before update or delete on public.payment_refund_items
  for each row execute function fee_private.financial_append_only();

do $$
declare
  t text;
begin
  foreach t in array array[
    'institute_receipt_profiles',
    'payments',
    'payment_splits',
    'payment_allocations',
    'receipt_snapshots',
    'student_credit_ledger',
    'payment_refunds',
    'payment_refund_items',
    'payment_correction_requests'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on sequence public.student_credit_ledger_id_seq from public, anon, authenticated, service_role;

-- Read grants: active members (Admin & Accountant) read authorized records via RLS; expired terms stay read-only.
-- Keep internal notes out of direct member reads. Admin cancellation details
-- remain available via get_receipt_snapshot.
grant select (institute_id, id, receipt_no, financial_year, student_id, paid_on, paid_at,
  total_received_paise, credit_used_paise, credit_added_paise, advance_discount_paise,
  advance_discount_policy_snapshot, allocation_mode, collected_by, collector_name, status,
  replaces_payment_id, replaced_by_payment_id, reversal_parent_label, reversed_by, reversed_at,
  version, created_at, updated_at) on public.payments to authenticated;
grant select on public.institute_receipt_profiles, public.payment_splits,
  public.payment_allocations, public.receipt_snapshots, public.student_credit_ledger,
  public.payment_refunds, public.payment_refund_items, public.payment_correction_requests to authenticated;

create policy read_member on public.institute_receipt_profiles for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.payments for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.payment_splits for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.payment_allocations for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.receipt_snapshots for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.student_credit_ledger for select to authenticated using (fee_private.member(institute_id));
create policy read_admin on public.payment_refunds for select to authenticated using (fee_private.member(institute_id, true));
create policy read_member on public.payment_refund_items for select to authenticated using (fee_private.member(institute_id));
create policy read_admin on public.payment_correction_requests for select to authenticated using (fee_private.member(institute_id, true));

-- ---------------------------------------------------------------------------
-- 6. Internal financial calculation & chronology helpers
-- ---------------------------------------------------------------------------
create function fee_private.student_credit_balance(p_institute_id uuid, p_student_id uuid) returns bigint
language sql stable set search_path = '' as $$
  select greatest(0::bigint, coalesce(sum(signed_delta_paise), 0::bigint))
  from public.student_credit_ledger
  where institute_id = p_institute_id and student_id = p_student_id;
$$;

-- Checks whether reversing a payment's credit creation would cause an earlier chronological shortfall.
-- A later deposit can NEVER retroactively cover an earlier credit spend or refund.
create function fee_private.check_credit_reversal_safe(
  p_institute_id uuid,
  p_student_id uuid,
  p_payment_id uuid
) returns bigint
language plpgsql stable set search_path = '' as $$
declare
  v_row record;
  v_running bigint := 0;
  v_shortfall bigint := 0;
begin
  for v_row in
    select l.signed_delta_paise
    from public.student_credit_ledger l
    where l.institute_id = p_institute_id
      and l.student_id = p_student_id
      and not (l.source_payment_id is not distinct from p_payment_id and l.movement_type = 'created')
    order by l.id asc
  loop
    v_running := v_running + v_row.signed_delta_paise;
    if v_running < 0 and (-v_running) > v_shortfall then
      v_shortfall := -v_running;
    end if;
  end loop;
  return v_shortfall;
end $$;

-- Authoritative student account snapshot helper (used by preview, execute, receipt snapshot, and reads).
create function fee_private.compute_student_account(
  p_institute_id uuid,
  p_student_id uuid,
  p_as_of_date date
) returns jsonb
language sql stable set search_path = '' as $$
  with ctx as (
    select to_char(p_as_of_date, 'YYYY-MM') as cur_ym,
           fee_private.student_credit_balance(p_institute_id, p_student_id) as credit_bal
  ),
  lines as (
    select
      c.id, c.period_month, c.category_code, c.charge_kind, c.description, c.due_date,
      c.original_paise, c.discount_paise, c.waiver_paise,
      greatest(0::bigint, c.original_paise - c.discount_paise - c.waiver_paise) as net_p,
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
      c.assessed_late_paise is not null as lf_frozen,
      c.late_fee_waived_paise as lf_waived,
      c.paid_late_paise as lf_paid,
      c.period_month > (select cur_ym from ctx) as is_future,
      c.version
    from public.fee_charges c
    where c.institute_id = p_institute_id and c.student_id = p_student_id
  ),
  derived as (
    select
      l.*,
      greatest(0::bigint, l.lf_gross - l.lf_waived - l.lf_paid) as lf_bal,
      l.p_bal + greatest(0::bigint, l.lf_gross - l.lf_waived - l.lf_paid) as total_bal,
      (not l.is_future and l.due_date < p_as_of_date and (l.p_bal + greatest(0::bigint, l.lf_gross - l.lf_waived - l.lf_paid)) > 0) as is_overdue,
      case when (l.p_bal + greatest(0::bigint, l.lf_gross - l.lf_waived - l.lf_paid)) > 0 and l.due_date < p_as_of_date
           then (p_as_of_date - l.due_date) else 0 end as days_past_due
    from lines l
  ),
  agg as (
    select
      coalesce(sum(total_bal) filter (where is_overdue), 0)::bigint as prev_dues,
      coalesce(sum(total_bal) filter (where not is_future and not is_overdue), 0)::bigint as cur_fees,
      coalesce(sum(total_bal) filter (where is_future), 0)::bigint as fut_charges,
      coalesce(sum(paid_principal_paise + lf_paid) filter (where is_future), 0)::bigint as fut_paid,
      coalesce(sum(original_paise), 0)::bigint as orig_total,
      coalesce(sum(discount_paise), 0)::bigint as disc_total,
      coalesce(sum(waiver_paise + lf_waived), 0)::bigint as waiv_total,
      coalesce(sum(greatest(0::bigint, lf_gross - lf_waived)), 0)::bigint as late_total,
      coalesce(sum(paid_principal_paise + lf_paid), 0)::bigint as paid_total,
      coalesce(max(days_past_due) filter (where is_overdue), 0)::integer as oldest_due_days
    from derived
  )
  select jsonb_build_object(
    'student_id', p_student_id,
    'as_of_date', p_as_of_date,
    'previous_dues_paise', a.prev_dues,
    'current_fees_paise', a.cur_fees,
    'future_charges_paise', a.fut_charges,
    'future_allocated_paid_paise', a.fut_paid,
    'total_original_paise', a.orig_total,
    'total_discounts_paise', a.disc_total,
    'total_waivers_paise', a.waiv_total,
    'total_late_fees_paise', a.late_total,
    'total_paid_allocated_paise', a.paid_total,
    'credit_balance_paise', c.credit_bal,
    'overdue_amount_paise', a.prev_dues,
    'total_outstanding_paise', a.prev_dues + a.cur_fees,
    'total_ledger_outstanding_paise', a.prev_dues + a.cur_fees + a.fut_charges,
    'total_payable_now_paise', greatest(0::bigint, a.prev_dues + a.cur_fees - c.credit_bal),
    'net_ledger_balance_paise', (a.prev_dues + a.cur_fees + a.fut_charges) - c.credit_bal,
    'oldest_due_days', a.oldest_due_days,
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'period_month', d.period_month,
        'category_code', d.category_code,
        'charge_kind', d.charge_kind,
        'description', d.description,
        'due_date', d.due_date,
        'original_paise', d.original_paise,
        'discount_paise', d.discount_paise,
        'waiver_paise', d.waiver_paise,
        'net_principal_paise', d.net_p,
        'paid_principal_paise', d.paid_principal_paise,
        'principal_balance_paise', d.p_bal,
        'late_fee_gross_paise', d.lf_gross,
        'late_fee_is_frozen', d.lf_frozen,
        'late_fee_waived_paise', d.lf_waived,
        'paid_late_paise', d.lf_paid,
        'late_fee_balance_paise', d.lf_bal,
        'total_balance_paise', d.total_bal,
        'is_future', d.is_future,
        'is_overdue', d.is_overdue,
        'days_past_due', d.days_past_due,
        'version', d.version
      ) order by d.due_date asc, d.id asc)
      from derived d
    ), '[]'::jsonb)
  )
  from agg a, ctx c;
$$;

-- Shared deterministic payment plan builder (reused by preview AND execute inside lock).
-- p_splits: jsonb array of {method, amount_paise, reference?}
-- p_manual_allocations: jsonb array of {charge_id, amount_paise} (required when mode='manual')
create function fee_private.build_payment_plan(
  p_institute_id uuid,
  p_student_id uuid,
  p_splits jsonb,
  p_allocation_mode text,
  p_manual_allocations jsonb,
  p_apply_credit boolean,
  p_include_future boolean,
  p_as_of_date date
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_cur_ym text := to_char(p_as_of_date, 'YYYY-MM');
  v_fresh bigint := 0;
  v_split jsonb;
  v_split_amt bigint;
  v_split_method text;
  v_split_ref text;
  v_splits_norm jsonb := '[]'::jsonb;
  v_sort integer := 0;
  v_credit_bal bigint;
  v_avail_credit bigint;
  v_total_avail bigint;
  v_min_months integer := 0;
  v_adv_bps integer := 0;
  v_settings_ver bigint := 0;
  v_seen_charges uuid[] := array[]::uuid[];
  v_raw_allocs jsonb := '[]'::jsonb;
  v_rem bigint;
  v_chg record;
  v_man jsonb;
  v_man_id uuid;
  v_man_amt bigint;
  v_take bigint;
  v_net_p bigint;
  v_p_bal bigint;
  v_lf_gross bigint;
  v_lf_bal bigint;
  v_tot_bal bigint;
  -- Advance discount pass (cumulative half-up rounding, exact parity with fee-collection.ts)
  v_adv_gross bigint := 0;
  v_adv_offered bigint := 0;
  v_adv_cum_disc bigint := 0;
  v_adv_next bigint := 0;
  v_adv_line_disc bigint := 0;
  v_adv_months text[] := array[]::text[];
  v_adv_map jsonb := '{}'::jsonb;
  v_adv_qualifies boolean := false;
  v_item jsonb;
  v_final_allocs jsonb := '[]'::jsonb;
  v_allocated bigint := 0;
  v_p_alloc bigint;
  v_lf_alloc bigint;
  v_eff_disc bigint;
  v_eff_amt bigint;
  v_credit_used bigint;
  v_credit_added bigint;
  v_prev_dues_before bigint := 0;
  v_cur_before bigint := 0;
  v_fut_before bigint := 0;
  v_orig_sel bigint := 0;
  v_disc_sel bigint := 0;
  v_waiv_sel bigint := 0;
  v_late_sel bigint := 0;
  v_prev_paid_sel bigint := 0;
  v_cur_after bigint := 0;
  v_fut_after bigint := 0;
  v_state_hash text;
  v_dup record;
  v_dup_json jsonb := jsonb_build_object('found', false);
begin
  if p_allocation_mode is null or p_allocation_mode not in ('oldest_first', 'manual') then
    raise exception 'Invalid allocation mode' using errcode = '22023';
  end if;

  if p_splits is null or jsonb_typeof(p_splits) <> 'array' then
    raise exception 'Payment splits must be a JSON array' using errcode = '22023';
  end if;

  for v_split in select value from jsonb_array_elements(p_splits) loop
    v_split_method := v_split->>'method';
    if v_split_method is null or v_split_method not in ('Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other') then
      raise exception 'Invalid payment method' using errcode = '22023';
    end if;
    v_split_amt := (v_split->>'amount_paise')::bigint;
    if v_split_amt is null or v_split_amt <= 0 then
      raise exception 'Each payment split must be a positive integer paise amount' using errcode = '22023';
    end if;
    v_split_ref := nullif(btrim(coalesce(v_split->>'reference', '')), '');
    if v_split_ref is not null and length(v_split_ref) > 80 then
      raise exception 'Payment reference exceeds 80 characters' using errcode = '22023';
    end if;
    v_fresh := v_fresh + v_split_amt;
    v_splits_norm := v_splits_norm || jsonb_build_array(jsonb_build_object(
      'method', v_split_method,
      'amount_paise', v_split_amt,
      'reference', v_split_ref,
      'sort_order', v_sort
    ));
    v_sort := v_sort + 1;
  end loop;

  v_credit_bal := fee_private.student_credit_balance(p_institute_id, p_student_id);
  v_avail_credit := case when coalesce(p_apply_credit, false) then v_credit_bal else 0::bigint end;
  v_total_avail := v_fresh + v_avail_credit;
  if v_total_avail <= 0 then
    raise exception 'Payment amount or applied credit must be positive' using errcode = '22023';
  end if;

  select coalesce(bs.advance_discount_min_months, 0),
         coalesce(bs.advance_discount_bps, 0),
         coalesce(bs.version, 0)
  into v_min_months, v_adv_bps, v_settings_ver
  from (select 1) _
  left join public.institute_billing_settings bs on bs.institute_id = p_institute_id;

  -- Compute before-payment aggregate balances for snapshot.
  select
    coalesce(sum(t.bal) filter (where t.is_overdue), 0)::bigint,
    coalesce(sum(t.bal) filter (where not t.is_future and not t.is_overdue), 0)::bigint,
    coalesce(sum(t.bal) filter (where t.is_future), 0)::bigint
  into v_prev_dues_before, v_cur_before, v_fut_before
  from (
    select
      c.period_month > v_cur_ym as is_future,
      (c.period_month <= v_cur_ym and c.due_date < p_as_of_date and (
        greatest(0::bigint, greatest(0::bigint, c.original_paise - c.discount_paise - c.waiver_paise) - c.paid_principal_paise)
        + greatest(0::bigint, coalesce(c.assessed_late_paise, fee_private.calc_late_fee_paise(
          c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
          c.due_date, p_as_of_date,
          coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )) - c.late_fee_waived_paise - c.paid_late_paise)
      ) > 0) as is_overdue,
      greatest(0::bigint, greatest(0::bigint, c.original_paise - c.discount_paise - c.waiver_paise) - c.paid_principal_paise)
        + greatest(0::bigint, coalesce(c.assessed_late_paise, fee_private.calc_late_fee_paise(
          c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
          c.due_date, p_as_of_date,
          coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )) - c.late_fee_waived_paise - c.paid_late_paise) as bal
    from public.fee_charges c
    where c.institute_id = p_institute_id and c.student_id = p_student_id
  ) t;

  -- Build raw allocations (oldest_first or manual).
  if p_allocation_mode = 'oldest_first' then
    v_rem := v_total_avail;
    for v_chg in
      select c.*
      from public.fee_charges c
      where c.institute_id = p_institute_id
        and c.student_id = p_student_id
        and (coalesce(p_include_future, true) or c.period_month <= v_cur_ym)
      order by c.due_date asc, c.id asc
    loop
      exit when v_rem <= 0;
      v_net_p := greatest(0::bigint, v_chg.original_paise - v_chg.discount_paise - v_chg.waiver_paise);
      v_p_bal := greatest(0::bigint, v_net_p - v_chg.paid_principal_paise);
      v_lf_gross := coalesce(
        v_chg.assessed_late_paise,
        fee_private.calc_late_fee_paise(
          v_chg.original_paise, v_chg.discount_paise, v_chg.waiver_paise, v_chg.paid_principal_paise,
          v_chg.due_date, p_as_of_date,
          coalesce((v_chg.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((v_chg.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(v_chg.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((v_chg.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((v_chg.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((v_chg.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )
      );
      v_lf_bal := greatest(0::bigint, v_lf_gross - v_chg.late_fee_waived_paise - v_chg.paid_late_paise);
      v_tot_bal := v_p_bal + v_lf_bal;
      continue when v_tot_bal <= 0;
      v_take := least(v_rem, v_tot_bal);
      v_raw_allocs := v_raw_allocs || jsonb_build_array(jsonb_build_object(
        'charge_id', v_chg.id,
        'period_month', v_chg.period_month,
        'category_code', v_chg.category_code,
        'description', v_chg.description,
        'due_date', v_chg.due_date,
        'is_future', v_chg.period_month > v_cur_ym,
        'original_paise', v_chg.original_paise,
        'discount_paise', v_chg.discount_paise,
        'waiver_paise', v_chg.waiver_paise,
        'paid_principal_paise', v_chg.paid_principal_paise,
        'paid_late_paise', v_chg.paid_late_paise,
        'late_fee_waived_paise', v_chg.late_fee_waived_paise,
        'assessed_late_paise', v_lf_gross,
        'principal_balance_paise', v_p_bal,
        'late_fee_balance_paise', v_lf_bal,
        'total_balance_paise', v_tot_bal,
        'offered_paise', v_take,
        'version', v_chg.version
      ));
      v_rem := v_rem - v_take;
    end loop;
  else
    if p_manual_allocations is null or jsonb_typeof(p_manual_allocations) <> 'array' then
      raise exception 'Manual allocations must be a JSON array' using errcode = '22023';
    end if;
    v_rem := 0;
    for v_man in select value from jsonb_array_elements(p_manual_allocations) loop
      v_man_id := (v_man->>'charge_id')::uuid;
      v_man_amt := (v_man->>'amount_paise')::bigint;
      if v_man_id is null or v_man_amt is null or v_man_amt <= 0 then
        raise exception 'Invalid manual allocation entry' using errcode = '22023';
      end if;
      if v_man_id = any(v_seen_charges) then
        raise exception 'Duplicate charge in manual allocations' using errcode = '22023';
      end if;
      v_seen_charges := array_append(v_seen_charges, v_man_id);

      select c.* into v_chg
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id and c.id = v_man_id;
      if not found then
        raise exception 'Selected fee charge does not belong to this student' using errcode = 'P0002';
      end if;
      v_net_p := greatest(0::bigint, v_chg.original_paise - v_chg.discount_paise - v_chg.waiver_paise);
      v_p_bal := greatest(0::bigint, v_net_p - v_chg.paid_principal_paise);
      v_lf_gross := coalesce(
        v_chg.assessed_late_paise,
        fee_private.calc_late_fee_paise(
          v_chg.original_paise, v_chg.discount_paise, v_chg.waiver_paise, v_chg.paid_principal_paise,
          v_chg.due_date, p_as_of_date,
          coalesce((v_chg.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((v_chg.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(v_chg.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((v_chg.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((v_chg.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((v_chg.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )
      );
      v_lf_bal := greatest(0::bigint, v_lf_gross - v_chg.late_fee_waived_paise - v_chg.paid_late_paise);
      v_tot_bal := v_p_bal + v_lf_bal;
      if p_include_future is false and v_chg.period_month > v_cur_ym then
        raise exception 'Future allocations excluded' using errcode = '22023';
      end if;
      if v_man_amt > v_tot_bal then
        raise exception 'Allocated amount exceeds charge balance (% paise)', v_tot_bal using errcode = '23514';
      end if;
      v_rem := v_rem + v_man_amt;
      v_raw_allocs := v_raw_allocs || jsonb_build_array(jsonb_build_object(
        'charge_id', v_chg.id,
        'period_month', v_chg.period_month,
        'category_code', v_chg.category_code,
        'description', v_chg.description,
        'due_date', v_chg.due_date,
        'is_future', v_chg.period_month > v_cur_ym,
        'original_paise', v_chg.original_paise,
        'discount_paise', v_chg.discount_paise,
        'waiver_paise', v_chg.waiver_paise,
        'paid_principal_paise', v_chg.paid_principal_paise,
        'paid_late_paise', v_chg.paid_late_paise,
        'late_fee_waived_paise', v_chg.late_fee_waived_paise,
        'assessed_late_paise', v_lf_gross,
        'principal_balance_paise', v_p_bal,
        'late_fee_balance_paise', v_lf_bal,
        'total_balance_paise', v_tot_bal,
        'offered_paise', v_man_amt,
        'version', v_chg.version
      ));
    end loop;
    if v_rem > v_total_avail then
      raise exception 'Allocated total exceeds payment plus available credit' using errcode = '23514';
    end if;
  end if;

  -- Sort raw allocations deterministically by (due_date, charge_id).
  select coalesce(jsonb_agg(x.val order by x.val->>'due_date' asc, x.val->>'charge_id' asc), '[]'::jsonb)
  into v_raw_allocs
  from jsonb_array_elements(v_raw_allocs) as x(val);

  -- Pass 2: Advance discount calculation (exact mirror of src/lib/fee-collection.ts).
  if v_min_months > 0 and v_adv_bps > 0 then
    for v_item in select value from jsonb_array_elements(v_raw_allocs) loop
      continue when not (v_item->>'is_future')::boolean
        or (v_item->>'category_code') <> 'tuition'
        or (v_item->>'paid_principal_paise')::bigint <> 0
        or (v_item->>'paid_late_paise')::bigint <> 0;
      v_tot_bal := (v_item->>'total_balance_paise')::bigint;
      v_take := (v_item->>'offered_paise')::bigint;
      v_adv_next := fee_private.round_half_up_div((v_adv_gross + v_tot_bal) * v_adv_bps::bigint, 10000::bigint);
      v_adv_line_disc := v_adv_next - v_adv_cum_disc;
      if (
        (p_allocation_mode = 'oldest_first' and (v_adv_offered + v_take) >= (v_adv_gross + v_tot_bal - v_adv_next))
        or (p_allocation_mode = 'manual' and v_take >= (v_tot_bal - v_adv_line_disc))
      ) and v_adv_line_disc < v_tot_bal then
        if not ((v_item->>'period_month') = any(v_adv_months)) then
          v_adv_months := array_append(v_adv_months, v_item->>'period_month');
        end if;
        v_adv_gross := v_adv_gross + v_tot_bal;
        v_adv_offered := v_adv_offered + v_take;
        v_adv_cum_disc := v_adv_next;
        v_adv_map := jsonb_set(v_adv_map, array[v_item->>'charge_id'], to_jsonb(v_adv_line_disc));
      end if;
    end loop;
    if coalesce(array_length(v_adv_months, 1), 0) >= v_min_months and v_adv_cum_disc > 0 then
      v_adv_qualifies := true;
    else
      v_adv_cum_disc := 0;
      v_adv_map := '{}'::jsonb;
    end if;
  end if;

  -- Pass 3: Final principal vs late fee split (principal settled first; unpaid late fee preserved!).
  for v_item in select value from jsonb_array_elements(v_raw_allocs) loop
    v_eff_disc := case when v_adv_qualifies then coalesce((v_adv_map->>(v_item->>'charge_id'))::bigint, 0) else 0::bigint end;
    v_p_bal := greatest(0::bigint, (v_item->>'principal_balance_paise')::bigint - v_eff_disc);
    v_lf_bal := (v_item->>'late_fee_balance_paise')::bigint;
    v_eff_amt := case when v_adv_map ? (v_item->>'charge_id') then (v_item->>'total_balance_paise')::bigint - v_eff_disc else (v_item->>'offered_paise')::bigint end;
    v_p_alloc := least(v_eff_amt, v_p_bal);
    v_lf_alloc := least(v_eff_amt - v_p_alloc, v_lf_bal);
    v_allocated := v_allocated + v_p_alloc + v_lf_alloc;

    v_orig_sel := v_orig_sel + (v_item->>'original_paise')::bigint;
    v_disc_sel := v_disc_sel + (v_item->>'discount_paise')::bigint + v_eff_disc;
    v_waiv_sel := v_waiv_sel + (v_item->>'waiver_paise')::bigint + (v_item->>'late_fee_waived_paise')::bigint;
    v_late_sel := v_late_sel + (v_item->>'assessed_late_paise')::bigint;
    v_prev_paid_sel := v_prev_paid_sel + (v_item->>'paid_principal_paise')::bigint + (v_item->>'paid_late_paise')::bigint;

    v_final_allocs := v_final_allocs || jsonb_build_array(jsonb_build_object(
      'charge_id', v_item->>'charge_id',
      'period_month', v_item->>'period_month',
      'category_code', v_item->>'category_code',
      'description', v_item->>'description',
      'is_future', (v_item->>'is_future')::boolean,
      'original_paise', (v_item->>'original_paise')::bigint,
      'discount_before_paise', (v_item->>'discount_paise')::bigint,
      'waiver_paise', (v_item->>'waiver_paise')::bigint,
      'previously_paid_paise', (v_item->>'paid_principal_paise')::bigint + (v_item->>'paid_late_paise')::bigint,
      'assessed_late_paise', (v_item->>'assessed_late_paise')::bigint,
      'principal_paise', v_p_alloc,
      'late_fee_paise', v_lf_alloc,
      'advance_discount_paise', v_eff_disc,
      'amount_paise', v_p_alloc + v_lf_alloc,
      'version', (v_item->>'version')::bigint
    ));
  end loop;

  v_credit_used := least(v_allocated, v_avail_credit);
  v_credit_added := v_fresh - (v_allocated - v_credit_used);
  if v_fresh = 0 and v_credit_used = 0 then
    raise exception 'No credit can be applied' using errcode = '22023';
  end if;
  if v_credit_added < 0 then
    raise exception 'Internal allocation imbalance detected' using errcode = '23514';
  end if;

  -- Resulting balances after payment.
  select
    greatest(0::bigint, (v_prev_dues_before + v_cur_before) - coalesce(sum((x->>'amount_paise')::bigint + (x->>'advance_discount_paise')::bigint) filter (where not (x->>'is_future')::boolean), 0)::bigint),
    greatest(0::bigint, v_fut_before - coalesce(sum((x->>'amount_paise')::bigint + (x->>'advance_discount_paise')::bigint) filter (where (x->>'is_future')::boolean), 0)::bigint)
  into v_cur_after, v_fut_after
  from jsonb_array_elements(v_final_allocs) x;

  -- Duplicate business-payment warning (10-minute window, separate from idempotency).
  if v_fresh > 0 then
    select p.id, p.receipt_no, p.total_received_paise, p.paid_at,
           (select string_agg(s.method, ' + ' order by s.sort_order) from public.payment_splits s where s.institute_id = p.institute_id and s.payment_id = p.id) as methods
    into v_dup
    from public.payments p
    where p.institute_id = p_institute_id
      and p.student_id = p_student_id
      and p.status = 'completed'
      and p.total_received_paise = v_fresh
      and p.paid_at >= clock_timestamp() - interval '10 minutes'
    order by p.paid_at desc, p.id desc
    limit 1;
    if found then
      v_dup_json := jsonb_build_object(
        'found', true,
        'payment_id', v_dup.id,
        'receipt_no', v_dup.receipt_no,
        'amount_paise', v_dup.total_received_paise,
        'paid_at', v_dup.paid_at,
        'methods', v_dup.methods
      );
    end if;
  end if;

  -- Authoritative preview state hash (invalidates stale previews if charges, credit, or billing settings change).
  v_state_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'student_id', p_student_id,
    'as_of', p_as_of_date,
    'settings_ver', v_settings_ver,
    'credit_bal', v_credit_bal,
    'balances', jsonb_build_array(v_prev_dues_before, v_cur_before, v_fut_before),
    'include_future', coalesce(p_include_future, true),
    'fresh', v_fresh,
    'apply_credit', coalesce(p_apply_credit, false),
    'mode', p_allocation_mode,
    'splits', v_splits_norm,
    'allocations', v_final_allocs
  ));

  return jsonb_build_object(
    'preview_hash', v_state_hash,
    'as_of_date', p_as_of_date,
    'splits', v_splits_norm,
    'fresh_received_paise', v_fresh,
    'credit_available_paise', v_credit_bal,
    'credit_used_paise', v_credit_used,
    'credit_added_paise', v_credit_added,
    'advance_discount_paise', v_adv_cum_disc,
    'advance_discount_months', coalesce(array_length(v_adv_months, 1), 0),
    'advance_discount_policy_snapshot', jsonb_build_object(
      'settings_version', v_settings_ver,
      'min_months', v_min_months,
      'bps', v_adv_bps
    ),
    'allocated_total_paise', v_allocated,
    'allocations', v_final_allocs,
    'previous_dues_before_paise', v_prev_dues_before,
    'current_outstanding_before_paise', v_prev_dues_before + v_cur_before,
    'upcoming_charges_before_paise', v_fut_before,
    'original_charges_paise', v_orig_sel,
    'discounts_paise', v_disc_sel,
    'waivers_paise', v_waiv_sel,
    'late_fees_paise', v_late_sel,
    'previously_paid_on_selected_paise', v_prev_paid_sel,
    'remaining_current_outstanding_paise', v_cur_after,
    'upcoming_charges_after_paise', v_fut_after,
    'credit_balance_after_paise', v_credit_bal - v_credit_used + v_credit_added,
    'resulting_ledger_balance_paise', (v_cur_after + v_fut_after) - (v_credit_bal - v_credit_used + v_credit_added),
    'duplicate_warning', v_dup_json
  );
end $$;

revoke all on function fee_private.student_credit_balance(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function fee_private.check_credit_reversal_safe(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function fee_private.compute_student_account(uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function fee_private.build_payment_plan(uuid, uuid, jsonb, text, jsonb, boolean, boolean, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Institute Receipt Display Profile RPC (Admin-only)
-- ---------------------------------------------------------------------------
create function public.upsert_institute_receipt_profile(
  p_institute_id uuid,
  p_request_key text,
  p_expected_version bigint,
  p_display_name text,
  p_address text default null,
  p_phone text default null,
  p_email text default null,
  p_logo_ref text default null,
  p_receipt_footer text default null,
  p_show_powered_by boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_row public.institute_receipt_profiles;
begin
  perform fee_private.lock_student_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'ver', p_expected_version, 'name', btrim(coalesce(p_display_name, '')),
    'addr', nullif(btrim(p_address), ''), 'phone', nullif(btrim(p_phone), ''),
    'email', nullif(btrim(p_email), ''), 'logo', nullif(btrim(p_logo_ref), ''),
    'footer', nullif(btrim(p_receipt_footer), ''), 'powered', coalesce(p_show_powered_by, true)
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'upsert_institute_receipt_profile', v_hash);
  if v_cached is not null then return v_cached; end if;

  if p_expected_version is null then
    insert into public.institute_receipt_profiles (
      institute_id, display_name, address, phone, email, logo_ref, receipt_footer, show_powered_by, updated_by
    ) values (
      p_institute_id, btrim(p_display_name), nullif(btrim(p_address), ''), nullif(btrim(p_phone), ''),
      nullif(btrim(p_email), ''), nullif(btrim(p_logo_ref), ''), nullif(btrim(p_receipt_footer), ''),
      coalesce(p_show_powered_by, true), auth.uid()
    ) returning * into v_row;
  else
    update public.institute_receipt_profiles set
      display_name = btrim(p_display_name),
      address = nullif(btrim(p_address), ''),
      phone = nullif(btrim(p_phone), ''),
      email = nullif(btrim(p_email), ''),
      logo_ref = nullif(btrim(p_logo_ref), ''),
      receipt_footer = nullif(btrim(p_receipt_footer), ''),
      show_powered_by = coalesce(p_show_powered_by, true),
      version = version + 1,
      updated_by = auth.uid(),
      updated_at = clock_timestamp()
    where institute_id = p_institute_id and version = p_expected_version
    returning * into v_row;
    if not found then
      raise exception 'Stale receipt profile version' using errcode = '40001';
    end if;
  end if;

  perform fee_private.log_financial_audit(p_institute_id, 'institute_receipt_profiles', p_institute_id, 'UPSERT',
    jsonb_build_object('version', v_row.version));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'upsert_institute_receipt_profile', v_hash,
    jsonb_build_object('profile', to_jsonb(v_row)));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Payment Preview & Atomic Collection RPCs (Admin & Accountant)
-- ---------------------------------------------------------------------------
create function public.preview_payment_collection(
  p_institute_id uuid,
  p_student_id uuid,
  p_splits jsonb,
  p_allocation_mode text default 'oldest_first',
  p_manual_allocations jsonb default null,
  p_apply_credit boolean default false,
  p_include_future boolean default true
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if not exists (select 1 from public.students where institute_id = p_institute_id and id = p_student_id) then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  return fee_private.build_payment_plan(
    p_institute_id, p_student_id, p_splits, p_allocation_mode,
    p_manual_allocations, p_apply_credit, p_include_future, v_today
  );
end $$;

create function public.collect_payment(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_splits jsonb,
  p_allocation_mode text,
  p_manual_allocations jsonb,
  p_apply_credit boolean,
  p_include_future boolean,
  p_expected_preview_hash text,
  p_confirm boolean default false,
  p_confirm_excess_credit boolean default false,
  p_confirm_duplicate boolean default false,
  p_note text default null,
  p_replaces_payment_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
  v_now timestamptz;
  v_fy text;
  v_req_hash text;
  v_cached jsonb;
  v_plan jsonb;
  v_stu record;
  v_inst_name text;
  v_rp public.institute_receipt_profiles;
  v_collector_name text;
  v_receipt_no text;
  v_payment public.payments;
  v_old_pay public.payments;
  v_split jsonb;
  v_alloc jsonb;
  v_chg public.fee_charges;
  v_credit_used bigint;
  v_credit_added bigint;
  v_fresh bigint;
  v_adv_disc bigint;
  v_snapshot jsonb;
begin
  -- Step 1: Lock tenant subscription & revalidate membership/active term.
  perform fee_private.lock_student_write(p_institute_id, false);

  if p_confirm is distinct from true then
    raise exception 'Explicit confirmation is required to record payment' using errcode = '22023';
  end if;

  v_req_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'student', p_student_id, 'splits', p_splits, 'mode', p_allocation_mode,
    'manual', p_manual_allocations, 'apply_credit', coalesce(p_apply_credit, false),
    'include_future', coalesce(p_include_future, true),
    'preview_hash', p_expected_preview_hash,
    'excess_ok', coalesce(p_confirm_excess_credit, false),
    'dup_ok', coalesce(p_confirm_duplicate, false),
    'note', nullif(btrim(p_note), ''),
    'replaces', p_replaces_payment_id
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'collect_payment', v_req_hash);
  if v_cached is not null then return v_cached; end if;

  -- Step 2: Lock student row.
  select s.id, s.student_id as code, s.name, s.guardian_name, s.batch_id,
         b.name as batch_name, c.name as class_name
  into v_stu
  from public.students s
  join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  join public.classes c on c.institute_id = b.institute_id and c.id = b.class_id
  where s.institute_id = p_institute_id and s.id = p_student_id
  for update of s;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;

  -- Step 3: Lock billing settings FOR SHARE.
  perform 1 from public.institute_billing_settings where institute_id = p_institute_id for share;

  -- Step 4: Lock all student fee charges in id ASC order (deadlock-free).
  perform 1 from public.fee_charges where institute_id = p_institute_id and student_id = p_student_id order by id asc for update;

  -- Optional replacement linkage check (must be cancelled, same student, not yet replaced).
  if p_replaces_payment_id is not null then
    select * into v_old_pay
    from public.payments
    where institute_id = p_institute_id and id = p_replaces_payment_id
    for update;
    if not found or v_old_pay.student_id <> p_student_id then
      raise exception 'Replacement target payment not found for this student' using errcode = 'P0002';
    end if;
    if v_old_pay.status <> 'cancelled' then
      raise exception 'Only a cancelled payment can be replaced' using errcode = '23514';
    end if;
    if v_old_pay.replaced_by_payment_id is not null then
      raise exception 'Cancelled payment already has a replacement receipt' using errcode = '23514';
    end if;
  end if;

  -- Date the event after lock waits. The term row is already locked, but time can pass.
  v_now := clock_timestamp();
  if exists (select 1 from public.institute_subscriptions
             where institute_id = p_institute_id and expires_at <= v_now) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  v_today := (v_now at time zone 'Asia/Kolkata')::date;
  v_fy := fee_private.indian_financial_year(v_today);

  -- Recompute authoritative payment plan under lock & verify stale-preview hash.
  v_plan := fee_private.build_payment_plan(
    p_institute_id, p_student_id, p_splits, p_allocation_mode,
    p_manual_allocations, p_apply_credit, p_include_future, v_today
  );
  if p_expected_preview_hash is null or (v_plan->>'preview_hash') <> p_expected_preview_hash then
    raise exception 'Stale payment preview; refresh preview and confirm again' using errcode = '40001';
  end if;

  v_fresh := (v_plan->>'fresh_received_paise')::bigint;
  v_credit_used := (v_plan->>'credit_used_paise')::bigint;
  v_credit_added := (v_plan->>'credit_added_paise')::bigint;
  v_adv_disc := (v_plan->>'advance_discount_paise')::bigint;

  if v_credit_added > 0 and p_confirm_excess_credit is distinct from true then
    raise exception 'Unallocated excess of % paise requires explicit confirmation to hold as student credit', v_credit_added using errcode = '22023';
  end if;

  if (v_plan->'duplicate_warning'->>'found')::boolean and p_confirm_duplicate is distinct from true then
    raise exception 'Possible duplicate payment matching receipt % within 10 minutes; confirm explicitly to proceed', (v_plan->'duplicate_warning'->>'receipt_no') using errcode = '23514';
  end if;

  -- Step 6: Allocate next FY receipt number (never reused).
  v_receipt_no := fee_private.next_receipt_no(p_institute_id, v_today);

  select name into v_inst_name from public.institutes where id = p_institute_id;
  select * into v_rp from public.institute_receipt_profiles where institute_id = p_institute_id;
  select coalesce(display_name, 'Staff') into v_collector_name from public.profiles where id = auth.uid();
  if v_collector_name is null then v_collector_name := 'Staff'; end if;

  insert into public.payments (
    institute_id, receipt_no, financial_year, student_id, paid_on, paid_at,
    total_received_paise, credit_used_paise, credit_added_paise, advance_discount_paise,
    advance_discount_policy_snapshot,
    allocation_mode, note, collected_by, collector_name, status, replaces_payment_id
  ) values (
    p_institute_id, v_receipt_no, v_fy, p_student_id, v_today, v_now,
    v_fresh, v_credit_used, v_credit_added, v_adv_disc,
    v_plan->'advance_discount_policy_snapshot',
    p_allocation_mode, nullif(btrim(p_note), ''), auth.uid(), v_collector_name, 'completed', p_replaces_payment_id
  ) returning * into v_payment;

  if p_replaces_payment_id is not null then
    update public.payments set replaced_by_payment_id = v_payment.id
    where institute_id = p_institute_id and id = p_replaces_payment_id;
  end if;

  -- Persist split breakdown.
  for v_split in select value from jsonb_array_elements(v_plan->'splits') loop
    insert into public.payment_splits (
      institute_id, payment_id, method, amount_paise, reference, sort_order
    ) values (
      p_institute_id, v_payment.id, v_split->>'method', (v_split->>'amount_paise')::bigint,
      nullif(v_split->>'reference', ''), (v_split->>'sort_order')::integer
    );
  end loop;

  -- Persist allocations & update fee_charges (freeze late fee when >0 or principal settled).
  for v_alloc in select value from jsonb_array_elements(v_plan->'allocations') loop
    select * into v_chg from public.fee_charges
    where institute_id = p_institute_id and id = (v_alloc->>'charge_id')::uuid;

    insert into public.payment_allocations (
      institute_id, payment_id, charge_id, student_id, period_month, category_code,
      description, principal_paise, late_fee_paise, advance_discount_paise,
      assessed_late_paise, is_future
    ) values (
      p_institute_id, v_payment.id, v_chg.id, p_student_id, v_chg.period_month, v_chg.category_code,
      v_chg.description, (v_alloc->>'principal_paise')::bigint, (v_alloc->>'late_fee_paise')::bigint,
      (v_alloc->>'advance_discount_paise')::bigint, (v_alloc->>'assessed_late_paise')::bigint,
      (v_alloc->>'is_future')::boolean
    );

    update public.fee_charges set
      discount_paise = discount_paise + (v_alloc->>'advance_discount_paise')::bigint,
      paid_principal_paise = paid_principal_paise + (v_alloc->>'principal_paise')::bigint,
      paid_late_paise = paid_late_paise + (v_alloc->>'late_fee_paise')::bigint,
      assessed_late_paise = case
        when assessed_late_paise is not null then assessed_late_paise
        when (v_alloc->>'assessed_late_paise')::bigint > 0 then (v_alloc->>'assessed_late_paise')::bigint
        when (paid_principal_paise + (v_alloc->>'principal_paise')::bigint) >= (original_paise - (discount_paise + (v_alloc->>'advance_discount_paise')::bigint) - waiver_paise) then 0::bigint
        else null
      end,
      late_fee_assessed_at = case
        when late_fee_assessed_at is not null then late_fee_assessed_at
        when (v_alloc->>'assessed_late_paise')::bigint > 0
             or (paid_principal_paise + (v_alloc->>'principal_paise')::bigint) >= (original_paise - (discount_paise + (v_alloc->>'advance_discount_paise')::bigint) - waiver_paise)
          then v_now
        else null
      end
    where institute_id = p_institute_id and id = v_chg.id;
  end loop;

  -- Traceable student credit movements.
  if v_credit_used > 0 then
    insert into public.student_credit_ledger (
      institute_id, student_id, movement_type, amount_paise, signed_delta_paise,
      source_payment_id, occurred_on, occurred_at, actor_id, note
    ) values (
      p_institute_id, p_student_id, 'applied', v_credit_used, -v_credit_used,
      v_payment.id, v_today, v_now, auth.uid(), format('Applied to %s', v_receipt_no)
    );
  end if;
  if v_credit_added > 0 then
    insert into public.student_credit_ledger (
      institute_id, student_id, movement_type, amount_paise, signed_delta_paise,
      source_payment_id, occurred_on, occurred_at, actor_id, note
    ) values (
      p_institute_id, p_student_id, 'created', v_credit_added, v_credit_added,
      v_payment.id, v_today, v_now, auth.uid(), format('Excess from %s', v_receipt_no)
    );
  end if;

  -- Immutable structured receipt snapshot (zero PDF/image blobs; parent-safe labels only!).
  v_snapshot := jsonb_build_object(
    'template_version', 1,
    'currency', 'INR',
    'receipt_no', v_receipt_no,
    'financial_year', v_fy,
    'paid_on', v_today,
    'paid_at', v_now,
    'institute_name', coalesce(v_rp.display_name, v_inst_name),
    'institute_address', v_rp.address,
    'institute_phone', v_rp.phone,
    'institute_email', v_rp.email,
    'institute_logo_ref', v_rp.logo_ref,
    'receipt_footer', v_rp.receipt_footer,
    'show_powered_by', coalesce(v_rp.show_powered_by, true),
    'student_id', v_stu.id,
    'student_code', v_stu.code,
    'student_name', v_stu.name,
    'guardian_name', v_stu.guardian_name,
    'class_name', v_stu.class_name,
    'batch_name', v_stu.batch_name,
    'collector_name', v_collector_name,
    'previous_dues_before_paise', (v_plan->>'previous_dues_before_paise')::bigint,
    'current_outstanding_before_paise', (v_plan->>'current_outstanding_before_paise')::bigint,
    'upcoming_charges_before_paise', (v_plan->>'upcoming_charges_before_paise')::bigint,
    'previously_paid_on_selected_paise', (v_plan->>'previously_paid_on_selected_paise')::bigint,
    'original_charges_paise', (v_plan->>'original_charges_paise')::bigint,
    'discounts_paise', (v_plan->>'discounts_paise')::bigint,
    'waivers_paise', (v_plan->>'waivers_paise')::bigint,
    'late_fees_paise', (v_plan->>'late_fees_paise')::bigint,
    'fresh_received_paise', v_fresh,
    'credit_used_paise', v_credit_used,
    'credit_added_paise', v_credit_added,
    'advance_discount_paise', v_adv_disc,
    'advance_discount_policy_snapshot', v_plan->'advance_discount_policy_snapshot',
    'current_outstanding_after_paise', (v_plan->>'remaining_current_outstanding_paise')::bigint,
    'upcoming_charges_after_paise', (v_plan->>'upcoming_charges_after_paise')::bigint,
    'credit_balance_after_paise', (v_plan->>'credit_balance_after_paise')::bigint,
    'balance_after_paise', (v_plan->>'resulting_ledger_balance_paise')::bigint,
    'splits', v_plan->'splits',
    'lines', v_plan->'allocations'
  );

  insert into public.receipt_snapshots (
    institute_id, payment_id, receipt_no, template_version, currency,
    issued_on, issued_at, collector_id, collector_name, snapshot
  ) values (
    p_institute_id, v_payment.id, v_receipt_no, 1, 'INR',
    v_today, v_now, auth.uid(), v_collector_name, v_snapshot
  );

  -- Non-PII audit event.
  perform fee_private.log_financial_audit(p_institute_id, 'payments', v_payment.id, 'INSERT',
    jsonb_build_object(
      'student_id', p_student_id, 'receipt_no', v_receipt_no,
      'fresh_received_paise', v_fresh, 'credit_used_paise', v_credit_used,
      'credit_added_paise', v_credit_added, 'advance_discount_paise', v_adv_disc,
      'replaces_payment_id', p_replaces_payment_id
    ));

  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'collect_payment', v_req_hash,
    jsonb_build_object(
      'payment_id', v_payment.id,
      'receipt_no', v_receipt_no,
      'paid_on', v_today,
      'fresh_received_paise', v_fresh,
      'credit_used_paise', v_credit_used,
      'credit_added_paise', v_credit_added,
      'advance_discount_paise', v_adv_disc,
      'remaining_current_outstanding_paise', (v_plan->>'remaining_current_outstanding_paise')::bigint,
      'upcoming_charges_after_paise', (v_plan->>'upcoming_charges_after_paise')::bigint,
      'credit_balance_after_paise', (v_plan->>'credit_balance_after_paise')::bigint
    ));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Payment Corrections & Admin Reversals (immutable, chronology-safe)
-- ---------------------------------------------------------------------------
create function fee_private.reverse_payment_core(
  p_institute_id uuid,
  p_payment_id uuid,
  p_expected_version bigint,
  p_reason_code text,
  p_reason text,
  p_parent_label text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
  v_now timestamptz;
  v_pay public.payments;
  v_shortfall bigint;
  v_alloc public.payment_allocations;
begin
  if p_reason_code is null or p_reason_code not in ('wrong_amount', 'wrong_student', 'duplicate_entry', 'bounced_cheque', 'mode_correction', 'admin_correction', 'other') then
    raise exception 'Invalid reversal reason code' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or length(btrim(p_reason)) < 2 then
    raise exception 'Reversal reason is required' using errcode = '22023';
  end if;

  select * into v_pay from public.payments
  where institute_id = p_institute_id and id = p_payment_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;

  -- Follow lock ordering: student FOR UPDATE -> charges FOR UPDATE -> payment FOR UPDATE.
  perform 1 from public.students where institute_id = p_institute_id and id = v_pay.student_id for update;
  perform 1 from public.fee_charges where institute_id = p_institute_id and student_id = v_pay.student_id order by id asc for update;
  select * into v_pay from public.payments
  where institute_id = p_institute_id and id = p_payment_id
  for update;

  -- Date the event after lock waits. The term row is already locked, but time can pass.
  v_now := clock_timestamp();
  if exists (select 1 from public.institute_subscriptions
             where institute_id = p_institute_id and expires_at <= v_now) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  v_today := (v_now at time zone 'Asia/Kolkata')::date;

  if v_pay.status = 'cancelled' then
    raise exception 'Payment is already cancelled' using errcode = '23514';
  end if;
  if p_expected_version is not null and v_pay.version <> p_expected_version then
    raise exception 'Stale payment version; refresh and retry' using errcode = '40001';
  end if;

  -- Block reversal if any advance_payment_refund was already issued against this payment.
  if exists (
    select 1 from public.payment_refunds
    where institute_id = p_institute_id and source_payment_id = v_pay.id
  ) then
    raise exception 'Cannot reverse %: refunds already exist against this payment', v_pay.receipt_no using errcode = '23514';
  end if;

  -- Chronological credit safety check: later deposits cannot cover earlier withdrawals.
  if v_pay.credit_added_paise > 0 then
    v_shortfall := fee_private.check_credit_reversal_safe(p_institute_id, v_pay.student_id, v_pay.id);
    if v_shortfall > 0 then
      raise exception 'Cannot reverse %: % paise of its unallocated credit has already been consumed or refunded', v_pay.receipt_no, v_shortfall using errcode = '23514';
    end if;
  end if;

  -- Reverse all charge allocations & advance discounts atomically.
  for v_alloc in
    select * from public.payment_allocations
    where institute_id = p_institute_id and payment_id = v_pay.id
    order by charge_id asc
  loop
    update public.fee_charges set
      paid_principal_paise = paid_principal_paise - v_alloc.principal_paise,
      paid_late_paise = paid_late_paise - v_alloc.late_fee_paise,
      discount_paise = discount_paise - v_alloc.advance_discount_paise
    where institute_id = p_institute_id and id = v_alloc.charge_id;
  end loop;

  -- Reverse student credit ledger movements.
  if v_pay.credit_added_paise > 0 then
    insert into public.student_credit_ledger (
      institute_id, student_id, movement_type, amount_paise, signed_delta_paise,
      source_payment_id, occurred_on, occurred_at, actor_id, note
    ) values (
      p_institute_id, v_pay.student_id, 'reversed_creation', v_pay.credit_added_paise, -v_pay.credit_added_paise,
      v_pay.id, v_today, v_now, auth.uid(), format('Reversed credit from %s', v_pay.receipt_no)
    );
  end if;
  if v_pay.credit_used_paise > 0 then
    insert into public.student_credit_ledger (
      institute_id, student_id, movement_type, amount_paise, signed_delta_paise,
      source_payment_id, occurred_on, occurred_at, actor_id, note
    ) values (
      p_institute_id, v_pay.student_id, 'reversed_application', v_pay.credit_used_paise, v_pay.credit_used_paise,
      v_pay.id, v_today, v_now, auth.uid(), format('Restored credit from %s', v_pay.receipt_no)
    );
  end if;

  update public.payments set
    status = 'cancelled',
    reversal_reason_code = p_reason_code,
    reversal_parent_label = coalesce(nullif(btrim(p_parent_label), ''), 'Receipt cancelled'),
    reversal_reason = btrim(p_reason),
    reversed_by = auth.uid(),
    reversed_at = v_now
  where institute_id = p_institute_id and id = v_pay.id
  returning * into v_pay;

  perform fee_private.log_financial_audit(p_institute_id, 'payments', v_pay.id, 'REVERSE',
    jsonb_build_object(
      'student_id', v_pay.student_id, 'receipt_no', v_pay.receipt_no,
      'reason_code', p_reason_code, 'reversed_paise', v_pay.total_received_paise,
      'advance_discount_reversed_paise', v_pay.advance_discount_paise
    ));

  return jsonb_build_object(
    'payment_id', v_pay.id,
    'receipt_no', v_pay.receipt_no,
    'status', 'cancelled',
    'original_amount_paise', v_pay.total_received_paise,
    'effective_received_paise', 0,
    'reversed_at', v_now
  );
end $$;
revoke all on function fee_private.reverse_payment_core(uuid, uuid, bigint, text, text, text) from public, anon, authenticated, service_role;

create function public.request_payment_correction(
  p_institute_id uuid,
  p_request_key text,
  p_payment_id uuid,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_pay public.payments;
  v_req public.payment_correction_requests;
begin
  perform fee_private.lock_student_write(p_institute_id, false);
  if nullif(btrim(coalesce(p_reason, '')), '') is null or length(btrim(p_reason)) < 2 then
    raise exception 'Correction reason is required' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'payment_id', p_payment_id, 'reason', btrim(p_reason)
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'request_payment_correction', v_hash);
  if v_cached is not null then return v_cached; end if;

  select * into v_pay from public.payments
  where institute_id = p_institute_id and id = p_payment_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  if v_pay.status <> 'completed' then
    raise exception 'Cannot request correction for an already cancelled receipt' using errcode = '23514';
  end if;

  insert into public.payment_correction_requests (
    institute_id, payment_id, receipt_no, student_id, requested_by, reason
  ) values (
    p_institute_id, v_pay.id, v_pay.receipt_no, v_pay.student_id, auth.uid(), btrim(p_reason)
  ) returning * into v_req;

  perform fee_private.log_financial_audit(p_institute_id, 'payment_correction_requests', v_req.id, 'INSERT',
    jsonb_build_object('payment_id', v_pay.id, 'receipt_no', v_pay.receipt_no));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'request_payment_correction', v_hash,
    jsonb_build_object('request_id', v_req.id, 'status', v_req.status));
end $$;

create function public.reverse_payment(
  p_institute_id uuid,
  p_request_key text,
  p_payment_id uuid,
  p_expected_version bigint,
  p_reason_code text,
  p_reason text,
  p_parent_label text default 'Receipt cancelled',
  p_confirm boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_res jsonb;
begin
  perform fee_private.lock_student_write(p_institute_id, true);
  if p_confirm is distinct from true then
    raise exception 'Explicit confirmation is required to reverse a payment' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'payment_id', p_payment_id, 'ver', p_expected_version,
    'code', p_reason_code, 'reason', btrim(coalesce(p_reason, '')),
    'label', btrim(coalesce(p_parent_label, 'Receipt cancelled'))
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'reverse_payment', v_hash);
  if v_cached is not null then return v_cached; end if;

  v_res := fee_private.reverse_payment_core(p_institute_id, p_payment_id, p_expected_version, p_reason_code, p_reason, p_parent_label);
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'reverse_payment', v_hash, v_res);
end $$;

create function public.resolve_payment_correction(
  p_institute_id uuid,
  p_request_key text,
  p_request_id uuid,
  p_expected_version bigint,
  p_action text, -- 'approve_reverse' | 'reject'
  p_resolution_note text,
  p_parent_label text default 'Receipt cancelled',
  p_confirm boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_req public.payment_correction_requests;
  v_rev jsonb;
begin
  perform fee_private.lock_student_write(p_institute_id, true);
  if p_action is null or p_action not in ('approve_reverse', 'reject') then
    raise exception 'Invalid correction action' using errcode = '22023';
  end if;
  if p_action = 'approve_reverse' and p_confirm is distinct from true then
    raise exception 'Explicit confirmation is required to approve reversal' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_resolution_note, '')), '') is null or length(btrim(p_resolution_note)) < 2 then
    raise exception 'Resolution note is required' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'req', p_request_id, 'ver', p_expected_version, 'action', p_action,
    'note', btrim(p_resolution_note), 'label', btrim(coalesce(p_parent_label, 'Receipt cancelled'))
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'resolve_payment_correction', v_hash);
  if v_cached is not null then return v_cached; end if;

  select * into v_req from public.payment_correction_requests
  where institute_id = p_institute_id and id = p_request_id
  for update;
  if not found then
    raise exception 'Correction request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Correction request already resolved' using errcode = '23514';
  end if;
  if p_expected_version is not null and v_req.version <> p_expected_version then
    raise exception 'Stale correction request version' using errcode = '40001';
  end if;

  if p_action = 'approve_reverse' then
    v_rev := fee_private.reverse_payment_core(p_institute_id, v_req.payment_id, null, 'admin_correction', p_resolution_note, p_parent_label);
    update public.payment_correction_requests set
      status = 'approved_reversed', resolved_by = auth.uid(), resolved_at = clock_timestamp(),
      resolution_note = btrim(p_resolution_note), version = version + 1
    where institute_id = p_institute_id and id = v_req.id;
    perform fee_private.log_financial_audit(p_institute_id, 'payment_correction_requests', v_req.id, 'APPROVE_REVERSE',
      jsonb_build_object('payment_id', v_req.payment_id, 'receipt_no', v_req.receipt_no));
    return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'resolve_payment_correction', v_hash,
      jsonb_build_object('request_id', v_req.id, 'status', 'approved_reversed', 'reversal', v_rev));
  else
    update public.payment_correction_requests set
      status = 'rejected', resolved_by = auth.uid(), resolved_at = clock_timestamp(),
      resolution_note = btrim(p_resolution_note), version = version + 1
    where institute_id = p_institute_id and id = v_req.id;
    perform fee_private.log_financial_audit(p_institute_id, 'payment_correction_requests', v_req.id, 'REJECT',
      jsonb_build_object('payment_id', v_req.payment_id, 'receipt_no', v_req.receipt_no));
    return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'resolve_payment_correction', v_hash,
      jsonb_build_object('request_id', v_req.id, 'status', 'rejected'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Refund Preview & Admin-only Approval RPCs (credit & advance refunds)
-- ---------------------------------------------------------------------------
create function fee_private.build_refund_plan(
  p_institute_id uuid,
  p_student_id uuid,
  p_refund_kind text,
  p_amount_paise bigint,
  p_source_payment_id uuid,
  p_source_charge_id uuid
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_credit_bal bigint;
  v_pay public.payments;
  v_alloc public.payment_allocations;
  v_chg public.fee_charges;
  v_already_refunded bigint := 0;
  v_max_source_refundable bigint := 0;
  v_min_months integer := 0;
  v_adv_bps integer := 0;
  v_other record;
  v_rem_gross bigint := 0;
  v_old_disc bigint := 0;
  v_clawback bigint := 0;
  v_reopened_items jsonb := '[]'::jsonb;
  v_reopened_other bigint := 0;
  v_cum_new bigint := 0;
  v_line_new bigint := 0;
  v_line_cb bigint := 0;
  v_hash text;
begin
  if p_refund_kind is null or p_refund_kind not in ('credit_refund', 'advance_payment_refund') then
    raise exception 'Invalid refund kind' using errcode = '22023';
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Refund amount must be positive' using errcode = '22023';
  end if;

  if p_refund_kind = 'credit_refund' then
    if p_source_payment_id is not null or p_source_charge_id is not null then
      raise exception 'Credit refunds draw from the student balance only' using errcode = '22023';
    end if;
    v_credit_bal := fee_private.student_credit_balance(p_institute_id, p_student_id);
    if p_amount_paise > v_credit_bal then
      raise exception 'Refund amount exceeds available credit (% paise)', v_credit_bal using errcode = '23514';
    end if;
    v_hash := fee_private.financial_payload_hash(jsonb_build_object(
      'kind', 'credit_refund', 'student', p_student_id, 'amt', p_amount_paise, 'credit_bal', v_credit_bal
    ));
    return jsonb_build_object(
      'preview_hash', v_hash,
      'refund_kind', 'credit_refund',
      'requested_refund_paise', p_amount_paise,
      'max_refundable_paise', v_credit_bal,
      'credit_balance_after_paise', v_credit_bal - p_amount_paise,
      'current_advance_discount_paise', 0,
      'recalculated_advance_discount_paise', 0,
      'advance_discount_clawback_paise', 0,
      'affected_charges', '[]'::jsonb
    );
  end if;

  -- Advance payment refund (partial or full refund of a future tuition charge paid by source_payment_id).
  select * into v_pay from public.payments
  where institute_id = p_institute_id and id = p_source_payment_id and student_id = p_student_id;
  if not found or v_pay.status <> 'completed' then
    raise exception 'Completed source payment not found for this student' using errcode = 'P0002';
  end if;

  select * into v_alloc from public.payment_allocations
  where institute_id = p_institute_id and payment_id = v_pay.id and charge_id = p_source_charge_id;
  if not found then
    raise exception 'Source charge was not paid by this payment' using errcode = 'P0002';
  end if;
  if not v_alloc.is_future then
    raise exception 'Advance payment refund applies only to future charges' using errcode = '23514';
  end if;

  select * into v_chg from public.fee_charges
  where institute_id = p_institute_id and id = p_source_charge_id;

  -- Strictly cap refund to the remaining refundable principal of THIS source payment allocation
  -- (never allow refunding principal contributed by a different payment on the same charge).
  select coalesce(sum(ri.refund_principal_paise), 0)::bigint
  into v_already_refunded
  from public.payment_refund_items ri
  join public.payment_refunds rf on rf.institute_id = ri.institute_id and rf.id = ri.refund_id
  where ri.institute_id = p_institute_id
    and rf.source_payment_id = v_pay.id
    and ri.charge_id = p_source_charge_id;

  v_max_source_refundable := least(
    v_chg.paid_principal_paise,
    greatest(0::bigint, v_alloc.principal_paise - v_already_refunded)
  );
  if v_max_source_refundable <= 0 or p_amount_paise > v_max_source_refundable then
    raise exception 'Refund amount exceeds remaining refundable allocation for this payment (% paise)', v_max_source_refundable using errcode = '23514';
  end if;

  -- Use the immutable advance discount policy captured on the source payment (never live settings).
  v_min_months := coalesce((v_pay.advance_discount_policy_snapshot->>'min_months')::integer, 0);
  v_adv_bps := coalesce((v_pay.advance_discount_policy_snapshot->>'bps')::integer, 0);

  -- Only tuition allocations participate in advance-tuition discount recalculation.
  if v_alloc.category_code = 'tuition' then
  -- Only funds from this receipt can preserve its qualifying months. A later
  -- top-up on the same charge must not undo an earlier refund.
  for v_other in
    with lines as (
      select a.charge_id, a.period_month, c.version, c.due_date,
             c.original_paise - c.waiver_paise - c.discount_paise as net_due,
             a.principal_paise - coalesce(r.returned, 0) as source_paid,
             a.advance_discount_paise - coalesce(r.clawed_back, 0) as eff_adv_disc
      from public.payment_allocations a
      join public.fee_charges c on c.institute_id = a.institute_id and c.id = a.charge_id
      cross join lateral (
        select sum(ri.refund_principal_paise)::bigint as returned,
               sum(ri.discount_clawback_paise)::bigint as clawed_back
        from public.payment_refund_items ri
        join public.payment_refunds rf on rf.institute_id = ri.institute_id and rf.id = ri.refund_id
        where ri.institute_id = a.institute_id and rf.source_payment_id = a.payment_id and ri.charge_id = a.charge_id
      ) r
      where a.institute_id = p_institute_id and a.payment_id = v_pay.id and a.is_future and a.category_code = 'tuition'
    ), eligible as (
      select *, net_due + eff_adv_disc as base_bal,
             charge_id <> p_source_charge_id and source_paid >= net_due and source_paid > 0 as funded
      from lines
    )
    select *, (select count(distinct period_month) from eligible where funded) as months
    from eligible order by due_date, charge_id
  loop
    v_old_disc := v_old_disc + v_other.eff_adv_disc;
    if v_min_months > 0 and v_adv_bps > 0 and v_other.months >= v_min_months and v_other.funded then
      v_rem_gross := v_rem_gross + v_other.base_bal;
      v_line_new := least(
        v_other.eff_adv_disc,
        fee_private.round_half_up_div(v_rem_gross * v_adv_bps::bigint, 10000::bigint) - v_cum_new
      );
      v_cum_new := v_cum_new + v_line_new;
    else
      v_line_new := 0;
    end if;
    v_line_cb := greatest(0::bigint, v_other.eff_adv_disc - v_line_new);
    if v_line_cb > 0 or v_other.charge_id = p_source_charge_id then
      v_clawback := v_clawback + v_line_cb;
      if v_other.charge_id <> p_source_charge_id then
        v_reopened_other := v_reopened_other + v_line_cb;
      end if;
      v_reopened_items := v_reopened_items || jsonb_build_array(jsonb_build_object(
        'charge_id', v_other.charge_id,
        'period_month', v_other.period_month,
        'is_source', v_other.charge_id = p_source_charge_id,
        'refund_principal_paise', case when v_other.charge_id = p_source_charge_id then p_amount_paise else 0 end,
        'discount_clawback_paise', v_line_cb,
        'version', v_other.version
      ));
    end if;
  end loop;

  else
    -- Non-tuition future charges (exam, transport, sports_kit, custom) never trigger
    -- advance tuition discount clawbacks, and MUST emit their source refund item so
    -- fee_charges.paid_principal_paise and payment_refund_items always reconcile atomically.
    v_reopened_items := jsonb_build_array(jsonb_build_object(
      'charge_id', v_chg.id,
      'period_month', v_chg.period_month,
      'is_source', true,
      'refund_principal_paise', p_amount_paise,
      'discount_clawback_paise', 0,
      'version', v_chg.version
    ));
  end if;

  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'kind', 'advance_payment_refund', 'student', p_student_id, 'pay', p_source_payment_id,
    'chg', p_source_charge_id, 'amt', p_amount_paise, 'cb', v_clawback, 'items', v_reopened_items
  ));

  return jsonb_build_object(
    'preview_hash', v_hash,
    'refund_kind', 'advance_payment_refund',
    'source_payment_id', p_source_payment_id,
    'source_charge_id', p_source_charge_id,
    'requested_refund_paise', p_amount_paise,
    'max_refundable_paise', v_max_source_refundable,
    'source_allocation_principal_paise', v_alloc.principal_paise,
    'source_already_refunded_paise', v_already_refunded,
    'advance_discount_policy_snapshot', v_pay.advance_discount_policy_snapshot,
    'current_advance_discount_paise', v_old_disc,
    'recalculated_advance_discount_paise', v_old_disc - v_clawback,
    'advance_discount_clawback_paise', v_clawback,
    'reopened_other_charges_paise', v_reopened_other,
    'affected_charges', v_reopened_items
  );
end $$;
revoke all on function fee_private.build_refund_plan(uuid, uuid, text, bigint, uuid, uuid) from public, anon, authenticated, service_role;

create function public.preview_payment_refund(
  p_institute_id uuid,
  p_student_id uuid,
  p_refund_kind text,
  p_amount_paise bigint,
  p_source_payment_id uuid default null,
  p_source_charge_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not fee_private.member(p_institute_id, true) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  return fee_private.build_refund_plan(
    p_institute_id, p_student_id, p_refund_kind, p_amount_paise, p_source_payment_id, p_source_charge_id
  );
end $$;

create function public.approve_payment_refund(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_refund_kind text,
  p_amount_paise bigint,
  p_method text,
  p_reason text,
  p_expected_preview_hash text,
  p_source_payment_id uuid default null,
  p_source_charge_id uuid default null,
  p_reference text default null,
  p_parent_label text default 'Approved refund',
  p_confirm boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date;
  v_now timestamptz;
  v_hash text;
  v_cached jsonb;
  v_plan jsonb;
  v_refund_no text;
  v_refund public.payment_refunds;
  v_item jsonb;
begin
  perform fee_private.lock_student_write(p_institute_id, true);
  if p_confirm is distinct from true then
    raise exception 'Explicit confirmation is required to approve refund' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other') then
    raise exception 'Invalid refund payment method' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or length(btrim(p_reason)) < 2 then
    raise exception 'Refund reason is required' using errcode = '22023';
  end if;

  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'student', p_student_id, 'kind', p_refund_kind, 'amt', p_amount_paise,
    'method', p_method, 'reason', btrim(p_reason), 'hash', p_expected_preview_hash,
    'pay', p_source_payment_id, 'chg', p_source_charge_id,
    'ref', nullif(btrim(p_reference), ''), 'label', btrim(coalesce(p_parent_label, 'Approved refund'))
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'approve_payment_refund', v_hash);
  if v_cached is not null then return v_cached; end if;

  -- Lock student, charges (id ASC), and payment in consistent order.
  perform 1 from public.students where institute_id = p_institute_id and id = p_student_id for update;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  perform 1 from public.fee_charges where institute_id = p_institute_id and student_id = p_student_id order by id asc for update;
  if p_source_payment_id is not null then
    perform 1 from public.payments where institute_id = p_institute_id and id = p_source_payment_id for update;
  end if;

  -- Date the event after lock waits. The term row is already locked, but time can pass.
  v_now := clock_timestamp();
  if exists (select 1 from public.institute_subscriptions
             where institute_id = p_institute_id and expires_at <= v_now) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  v_today := (v_now at time zone 'Asia/Kolkata')::date;

  v_plan := fee_private.build_refund_plan(
    p_institute_id, p_student_id, p_refund_kind, p_amount_paise, p_source_payment_id, p_source_charge_id
  );
  if p_expected_preview_hash is null or (v_plan->>'preview_hash') <> p_expected_preview_hash then
    raise exception 'Stale refund preview; refresh preview and confirm again' using errcode = '40001';
  end if;

  v_refund_no := fee_private.next_refund_no(p_institute_id, v_today);

  insert into public.payment_refunds (
    institute_id, refund_no, student_id, refund_kind, source_payment_id, source_charge_id,
    refunded_on, amount_paise, advance_discount_clawback_paise, method, reference,
    reason, parent_label, approved_by, created_at
  ) values (
    p_institute_id, v_refund_no, p_student_id, p_refund_kind, p_source_payment_id, p_source_charge_id,
    v_today, p_amount_paise, coalesce((v_plan->>'advance_discount_clawback_paise')::bigint, 0),
    p_method, nullif(btrim(p_reference), ''), btrim(p_reason),
    coalesce(nullif(btrim(p_parent_label), ''), 'Approved refund'), auth.uid(), v_now
  ) returning * into v_refund;

  if p_refund_kind = 'credit_refund' then
    insert into public.student_credit_ledger (
      institute_id, student_id, movement_type, amount_paise, signed_delta_paise,
      source_refund_id, occurred_on, occurred_at, actor_id, note
    ) values (
      p_institute_id, p_student_id, 'refunded', p_amount_paise, -p_amount_paise,
      v_refund.id, v_today, v_now, auth.uid(), format('Refund %s', v_refund_no)
    );
  else
    if jsonb_array_length(v_plan->'affected_charges') = 0 then
      raise exception 'Internal refund plan missing affected charge' using errcode = '23514';
    end if;
    for v_item in select value from jsonb_array_elements(v_plan->'affected_charges') loop
      insert into public.payment_refund_items (
        institute_id, refund_id, charge_id, refund_principal_paise, discount_clawback_paise
      ) values (
        p_institute_id, v_refund.id, (v_item->>'charge_id')::uuid,
        (v_item->>'refund_principal_paise')::bigint,
        (v_item->>'discount_clawback_paise')::bigint
      );
      update public.fee_charges set
        paid_principal_paise = paid_principal_paise - (v_item->>'refund_principal_paise')::bigint,
        discount_paise = discount_paise - (v_item->>'discount_clawback_paise')::bigint
      where institute_id = p_institute_id and id = (v_item->>'charge_id')::uuid;
    end loop;
  end if;

  perform fee_private.log_financial_audit(p_institute_id, 'payment_refunds', v_refund.id, 'INSERT',
    jsonb_build_object(
      'student_id', p_student_id, 'refund_no', v_refund_no, 'refund_kind', p_refund_kind,
      'amount_paise', p_amount_paise, 'advance_discount_clawback_paise', v_refund.advance_discount_clawback_paise
    ));

  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'approve_payment_refund', v_hash,
    jsonb_build_object(
      'refund_id', v_refund.id,
      'refund_no', v_refund_no,
      'amount_paise', v_refund.amount_paise,
      'advance_discount_clawback_paise', v_refund.advance_discount_clawback_paise,
      'refunded_on', v_today
    ));
end $$;

-- ---------------------------------------------------------------------------
-- 11. Read RPCs: Summary, Statement, Receipt Regeneration, History,
--     Reconciliation & WhatsApp Sharing Contracts
--     (Admin & Accountant; expired terms preserve authorized read-only access)
-- ---------------------------------------------------------------------------
create function public.get_student_account_summary(
  p_institute_id uuid,
  p_student_id uuid,
  p_as_of_date date default null
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when fee_private.member(p_institute_id)
      and exists (select 1 from public.students where institute_id = p_institute_id and id = p_student_id)
    then fee_private.compute_student_account(
      p_institute_id, p_student_id, coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date)
    )
    else null
  end;
$$;

create function public.get_receipt_snapshot(
  p_institute_id uuid,
  p_payment_id uuid
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'payment_id', p.id,
    'receipt_no', p.receipt_no,
    'status', p.status,
    'original_amount_paise', p.total_received_paise,
    'effective_received_paise', case when p.status = 'completed' then p.total_received_paise else 0::bigint end,
    'cancelled_at', p.reversed_at,
    'cancelled_by_name', (select pr.display_name from public.profiles pr where pr.id = p.reversed_by),
    'cancellation_parent_label', p.reversal_parent_label,
    'cancellation_internal_reason', case when fee_private.member(p_institute_id, true) then p.reversal_reason else null end,
    'replaces_receipt_no', (select rp.receipt_no from public.payments rp where rp.institute_id = p.institute_id and rp.id = p.replaces_payment_id),
    'replacement_receipt_no', (select np.receipt_no from public.payments np where np.institute_id = p.institute_id and np.id = p.replaced_by_payment_id),
    'template_version', rs.template_version,
    'currency', rs.currency,
    'issued_on', rs.issued_on,
    'issued_at', rs.issued_at,
    'snapshot', rs.snapshot
  )
  from public.payments p
  join public.receipt_snapshots rs on rs.institute_id = p.institute_id and rs.payment_id = p.id
  where p.institute_id = p_institute_id
    and p.id = p_payment_id
    and fee_private.member(p_institute_id);
$$;

create function public.get_payment_history(
  p_institute_id uuid,
  p_student_id uuid default null,
  p_limit integer default 50,
  p_after_paid_at timestamptz default null,
  p_after_id uuid default null
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when fee_private.member(p_institute_id) then jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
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
        'advance_discount_paise', p.advance_discount_paise,
        'status', p.status,
        'collector_name', p.collector_name,
        'splits', coalesce((
          select jsonb_agg(jsonb_build_object('method', sp.method, 'amount_paise', sp.amount_paise, 'reference', sp.reference) order by sp.sort_order)
          from public.payment_splits sp where sp.institute_id = p.institute_id and sp.payment_id = p.id
        ), '[]'::jsonb)
      ) order by p.paid_at desc, p.id desc)
      from (
        select *
        from public.payments p2
        where p2.institute_id = p_institute_id
          and (p_student_id is null or p2.student_id = p_student_id)
          and (p_after_paid_at is null or (p2.paid_at, p2.id) < (p_after_paid_at, p_after_id))
        order by p2.paid_at desc, p2.id desc
        limit greatest(1, least(coalesce(p_limit, 50), 100))
      ) p
      join public.students s on s.institute_id = p.institute_id and s.id = p.student_id
    ), '[]'::jsonb)
  ) else null end;
$$;

create function public.get_student_fee_statement(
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
             'charge' as kind, c.description as lbl, c.period_month as ref,
             c.original_paise as debit, 0::bigint as credit
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id
      union all
      select 'disc-' || c.id, c.due_date, 2, c.created_at,
             'discount', case when v_redact then 'Approved fee discount' else 'Discount applied' end, c.period_month,
             0::bigint, c.discount_paise
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id and c.discount_paise > 0
      union all
      select 'wav-' || w.id, (w.created_at at time zone 'Asia/Kolkata')::date, 3, w.created_at,
             'waiver', case when v_redact then w.parent_label else w.parent_label || ': ' || w.internal_reason_note end, w.period_month,
             0::bigint, w.amount_paise
      from public.fee_waivers w
      where w.institute_id = p_institute_id and w.student_id = p_student_id
      union all
      select 'late-' || c.id, c.due_date, 4, c.created_at,
             'late_fee', 'Late fee: ' || c.description, c.period_month,
             coalesce(c.assessed_late_paise, fee_private.calc_late_fee_paise(
               c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
               c.due_date, v_today,
               coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
               coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
               coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
               coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
               coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
               coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
             )), 0::bigint
      from public.fee_charges c
      where c.institute_id = p_institute_id and c.student_id = p_student_id
      union all
      select 'lwav-' || lw.id, (lw.created_at at time zone 'Asia/Kolkata')::date, 5, lw.created_at,
             'late_fee_waiver', case when v_redact then lw.parent_label else lw.parent_label || ': ' || lw.internal_reason_note end, null::text,
             0::bigint, lw.amount_paise
      from public.late_fee_waivers lw
      where lw.institute_id = p_institute_id and lw.student_id = p_student_id
      union all
      select 'pay-' || p.id, p.paid_on, 6, p.paid_at,
             'payment', 'Payment received', p.receipt_no,
             0::bigint, p.total_received_paise
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.total_received_paise > 0
      union all
      select 'cred-' || p.id, p.paid_on, 7, p.paid_at,
             'credit_applied', 'Existing credit applied', p.receipt_no,
             0::bigint, 0::bigint
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.credit_used_paise > 0
      union all
      select 'ref-' || r.id, r.refunded_on, 8, r.created_at,
             'refund', case when v_redact then r.parent_label else r.parent_label || ': ' || r.reason end, r.refund_no,
             r.amount_paise, 0::bigint
      from public.payment_refunds r
      where r.institute_id = p_institute_id and r.student_id = p_student_id
      union all
      select 'rev-' || p.id, (p.reversed_at at time zone 'Asia/Kolkata')::date, 9, p.reversed_at,
             'reversal', case when v_redact then coalesce(p.reversal_parent_label, 'Receipt cancelled') else coalesce(p.reversal_reason, 'Receipt cancelled') end, p.receipt_no,
             p.total_received_paise, 0::bigint
      from public.payments p
      where p.institute_id = p_institute_id and p.student_id = p_student_id and p.status = 'cancelled' and p.total_received_paise > 0
    )
    select * from raw
    where debit > 0 or credit > 0 or kind = 'credit_applied'
    order by dt asc, rnk asc, ts asc, eid asc
  loop
    if v_ev.dt < p_from_date then
      v_opening := v_opening + v_ev.debit - v_ev.credit;
    elsif v_ev.dt <= p_to_date then
      if jsonb_array_length(v_rows) = 0 then
        v_running := v_opening;
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
          'id', 'opening', 'date', p_from_date, 'kind', 'opening', 'label', 'Opening balance',
          'ref', null, 'debit_paise', 0, 'credit_paise', 0, 'running_balance_paise', v_opening
        ));
      end if;
      v_running := v_running + v_ev.debit - v_ev.credit;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object(
        'id', v_ev.eid, 'date', v_ev.dt, 'kind', v_ev.kind, 'label', v_ev.lbl,
        'ref', v_ev.ref, 'debit_paise', v_ev.debit, 'credit_paise', v_ev.credit, 'running_balance_paise', v_running
      ));
    end if;
  end loop;

  if jsonb_array_length(v_rows) = 0 then
    v_running := v_opening;
    v_rows := jsonb_build_array(jsonb_build_object(
      'id', 'opening', 'date', p_from_date, 'kind', 'opening', 'label', 'Opening balance',
      'ref', null, 'debit_paise', 0, 'credit_paise', 0, 'running_balance_paise', v_opening
    ));
  end if;
  v_rows := v_rows || jsonb_build_array(jsonb_build_object(
    'id', 'closing', 'date', p_to_date, 'kind', 'closing', 'label', 'Closing balance',
    'ref', null, 'debit_paise', 0, 'credit_paise', 0, 'running_balance_paise', v_running
  ));

  return jsonb_build_object(
    'student_id', p_student_id,
    'from_date', p_from_date,
    'to_date', p_to_date,
    'redacted', v_redact,
    'opening_balance_paise', v_opening,
    'closing_balance_paise', v_running,
    'current_payable_now_paise', (v_acct->>'total_payable_now_paise')::bigint,
    'upcoming_charges_paise', (v_acct->>'future_charges_paise')::bigint,
    'credit_balance_paise', (v_acct->>'credit_balance_paise')::bigint,
    'rows', v_rows
  );
end $$;

create function public.get_financial_reconciliation(
  p_institute_id uuid,
  p_from_date date default null,
  p_to_date date default null
) returns jsonb
language sql stable security definer set search_path = '' as $$
  with bounds as (
    select coalesce(p_from_date, date '2000-01-01') as d_from,
           coalesce(p_to_date, date '2199-12-31') as d_to
  ),
  pay as (
    select
      coalesce(sum(p.total_received_paise) filter (where p.status = 'completed'), 0)::bigint as gross_completed,
      coalesce(sum(p.total_received_paise) filter (where p.status = 'cancelled'), 0)::bigint as cancelled_orig,
      coalesce(count(*) filter (where p.status = 'completed'), 0)::bigint as completed_count,
      coalesce(count(*) filter (where p.status = 'cancelled'), 0)::bigint as cancelled_count
    from public.payments p, bounds b
    where p.institute_id = p_institute_id and p.paid_on between b.d_from and b.d_to
  ),
  reversals as (
    select coalesce(sum(p.total_received_paise), 0)::bigint as amount
    from public.payments p, bounds b
    where p.institute_id = p_institute_id and p.status = 'cancelled'
      and (p.reversed_at at time zone 'Asia/Kolkata')::date between b.d_from and b.d_to
  ),
  ref as (
    select
      coalesce(sum(r.amount_paise) filter (where r.refund_kind = 'credit_refund'), 0)::bigint as credit_refunds,
      coalesce(sum(r.amount_paise) filter (where r.refund_kind = 'advance_payment_refund'), 0)::bigint as advance_refunds,
      coalesce(sum(r.amount_paise), 0)::bigint as total_refunds
    from public.payment_refunds r, bounds b
    where r.institute_id = p_institute_id and r.refunded_on between b.d_from and b.d_to
  ),
  methods as (
    select coalesce(jsonb_object_agg(m.method, m.amt), '{}'::jsonb) as by_method
    from (
      select s.method, sum(s.amount_paise)::bigint as amt
      from public.payment_splits s
      join public.payments p on p.institute_id = s.institute_id and p.id = s.payment_id
      join bounds b on true
      where s.institute_id = p_institute_id and p.status = 'completed' and p.paid_on between b.d_from and b.d_to
      group by s.method
    ) m
  ),
  alloc_check as (
    select
      coalesce(sum(a.principal_paise), 0)::bigint as alloc_p,
      coalesce(sum(a.late_fee_paise), 0)::bigint as alloc_lf
    from public.payment_allocations a
    join public.payments p on p.institute_id = a.institute_id and p.id = a.payment_id
    where a.institute_id = p_institute_id and p.status = 'completed'
  ),
  adv_ref_sum as (
    select coalesce(sum(amount_paise), 0)::bigint as adv_ref_p
    from public.payment_refunds
    where institute_id = p_institute_id and refund_kind = 'advance_payment_refund'
  ),
  chg_sum as (
    select
      coalesce(sum(original_paise), 0)::bigint as orig,
      coalesce(sum(discount_paise), 0)::bigint as disc,
      coalesce(sum(waiver_paise), 0)::bigint as waiv,
      coalesce(sum(paid_principal_paise), 0)::bigint as chg_paid_p,
      coalesce(sum(paid_late_paise), 0)::bigint as chg_paid_lf
    from public.fee_charges
    where institute_id = p_institute_id
  ),
  cred_sum as (
    select coalesce(sum(signed_delta_paise), 0)::bigint as net_credit
    from public.student_credit_ledger
    where institute_id = p_institute_id
  )
  select case when fee_private.member(p_institute_id) then jsonb_build_object(
    'gross_collection_paise', pay.gross_completed,
    'cancelled_receipts_original_paise', pay.cancelled_orig,
    'completed_receipt_count', pay.completed_count,
    'cancelled_receipt_count', pay.cancelled_count,
    'credit_refunds_paise', ref.credit_refunds,
    'advance_refunds_paise', ref.advance_refunds,
    'total_refunds_paise', ref.total_refunds,
    'event_gross_paise', pay.gross_completed + pay.cancelled_orig,
    'reversals_paise', reversals.amount,
    'effective_net_collection_paise', pay.gross_completed + pay.cancelled_orig - reversals.amount - ref.total_refunds,
    'by_method_paise', methods.by_method,
    'total_charges_original_paise', chg_sum.orig,
    'total_discounts_paise', chg_sum.disc,
    'total_waivers_paise', chg_sum.waiv,
    'total_student_credit_paise', cred_sum.net_credit,
    'is_balanced', (
      chg_sum.chg_paid_p = (alloc_check.alloc_p - adv_ref_sum.adv_ref_p)
      and chg_sum.chg_paid_lf = alloc_check.alloc_lf
      and not exists (
        select 1 from public.student_credit_ledger
        where institute_id = p_institute_id group by student_id having sum(signed_delta_paise) < 0
      )
      and not exists (
        select 1 from public.payments p
        where p.institute_id = p_institute_id and (
          p.total_received_paise <> coalesce((select sum(s.amount_paise) from public.payment_splits s
            where s.institute_id = p.institute_id and s.payment_id = p.id), 0)
          or p.total_received_paise + p.credit_used_paise - p.credit_added_paise <>
            coalesce((select sum(a.principal_paise + a.late_fee_paise) from public.payment_allocations a
              where a.institute_id = p.institute_id and a.payment_id = p.id), 0)
        )
      )
      and chg_sum.chg_paid_p + chg_sum.chg_paid_lf + cred_sum.net_credit =
        (select coalesce(sum(total_received_paise), 0) from public.payments
         where institute_id = p_institute_id and status = 'completed')
        - (select coalesce(sum(amount_paise), 0) from public.payment_refunds where institute_id = p_institute_id)
    )
  ) else null end
  from pay, reversals, ref, methods, alloc_check, adv_ref_sum, chg_sum, cred_sum;
$$;

-- WhatsApp sharing data contracts (NO auto-send, NO public receipt URLs, NO private reasons!).
create function public.get_receipt_share_payload(
  p_institute_id uuid,
  p_payment_id uuid
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'channel', 'whatsapp_prefill',
    'requires_review', true,
    'disclaimer', 'Opening WhatsApp does not confirm delivery.',
    'share_kind', case when p.status = 'completed' then 'payment_receipt' else 'cancelled_receipt_notice' end,
    'can_share_as_payment_receipt', (p.status = 'completed'),
    'has_contact', (nullif(btrim(coalesce(case when s.whatsapp_same then s.mobile else s.whatsapp_mobile end, '')), '') is not null),
    'contact_source', case when s.whatsapp_same then 'primary_mobile' else 'whatsapp_mobile' end,
    'recipient_mobile', nullif(btrim(coalesce(case when s.whatsapp_same then s.mobile else s.whatsapp_mobile end, '')), ''),
    'institute_name', rs.snapshot->>'institute_name',
    'student_name', rs.snapshot->>'student_name',
    'student_code', rs.snapshot->>'student_code',
    'receipt_no', p.receipt_no,
    'status', p.status,
    'cancellation_parent_label', p.reversal_parent_label,
    'replacement_receipt_no', (select np.receipt_no from public.payments np where np.institute_id = p.institute_id and np.id = p.replaced_by_payment_id),
    'paid_on', p.paid_on,
    'amount_received_paise', case when p.status = 'completed' then p.total_received_paise else 0::bigint end,
    'original_amount_paise', p.total_received_paise,
    'credit_used_paise', p.credit_used_paise,
    'credit_added_paise', p.credit_added_paise,
    'current_payable_now_paise', (fee_private.compute_student_account(p_institute_id, p.student_id, (statement_timestamp() at time zone 'Asia/Kolkata')::date)->>'total_payable_now_paise')::bigint,
    'overdue_paise', (fee_private.compute_student_account(p_institute_id, p.student_id, (statement_timestamp() at time zone 'Asia/Kolkata')::date)->>'overdue_amount_paise')::bigint,
    'upcoming_excluded_paise', (fee_private.compute_student_account(p_institute_id, p.student_id, (statement_timestamp() at time zone 'Asia/Kolkata')::date)->>'future_charges_paise')::bigint
  )
  from public.payments p
  join public.receipt_snapshots rs on rs.institute_id = p.institute_id and rs.payment_id = p.id
  join public.students s on s.institute_id = p.institute_id and s.id = p.student_id
  where p.institute_id = p_institute_id
    and p.id = p_payment_id
    and fee_private.member(p_institute_id);
$$;

create function public.get_pending_reminder_payload(
  p_institute_id uuid,
  p_student_id uuid,
  p_as_of_date date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date);
  v_acct jsonb;
  v_stu record;
  v_inst_name text;
  v_periods jsonb;
  v_payable bigint;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  select s.id, s.name, s.student_id as code, s.mobile, s.whatsapp_same, s.whatsapp_mobile
  into v_stu
  from public.students s
  where s.institute_id = p_institute_id and s.id = p_student_id;
  if not found then
    return null;
  end if;
  select coalesce(rp.display_name, i.name) into v_inst_name
  from public.institutes i
  left join public.institute_receipt_profiles rp on rp.institute_id = i.id
  where i.id = p_institute_id;

  v_acct := fee_private.compute_student_account(p_institute_id, p_student_id, v_today);
  v_payable := (v_acct->>'total_payable_now_paise')::bigint;

  select coalesce(jsonb_agg(distinct (c->>'period_month') order by (c->>'period_month')), '[]'::jsonb)
  into v_periods
  from jsonb_array_elements(v_acct->'charges') c
  where not (c->>'is_future')::boolean and (c->>'total_balance_paise')::bigint > 0;

  return jsonb_build_object(
    'channel', 'whatsapp_prefill',
    'requires_review', true,
    'disclaimer', 'Opening WhatsApp does not confirm delivery.',
    'has_pending_dues', v_payable > 0,
    'has_contact', (nullif(btrim(coalesce(case when v_stu.whatsapp_same then v_stu.mobile else v_stu.whatsapp_mobile end, '')), '') is not null),
    'can_send_reminder', (v_payable > 0 and nullif(btrim(coalesce(case when v_stu.whatsapp_same then v_stu.mobile else v_stu.whatsapp_mobile end, '')), '') is not null),
    'contact_source', case when v_stu.whatsapp_same then 'primary_mobile' else 'whatsapp_mobile' end,
    'recipient_mobile', nullif(btrim(coalesce(case when v_stu.whatsapp_same then v_stu.mobile else v_stu.whatsapp_mobile end, '')), ''),
    'institute_name', v_inst_name,
    'student_name', v_stu.name,
    'student_code', v_stu.code,
    'as_of_date', v_today,
    'pending_periods', v_periods,
    'overdue_paise', (v_acct->>'overdue_amount_paise')::bigint,
    'current_due_paise', (v_acct->>'current_fees_paise')::bigint,
    'credit_balance_paise', (v_acct->>'credit_balance_paise')::bigint,
    'payable_now_paise', v_payable,
    'upcoming_excluded_paise', (v_acct->>'future_charges_paise')::bigint
  );
end $$;

-- ---------------------------------------------------------------------------
-- 12. Strict RPC privilege lock-down (authenticated only)
-- ---------------------------------------------------------------------------
revoke all on function public.upsert_institute_receipt_profile(uuid, text, bigint, text, text, text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.preview_payment_collection(uuid, uuid, jsonb, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;
revoke all on function public.collect_payment(uuid, text, uuid, jsonb, text, jsonb, boolean, boolean, text, boolean, boolean, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.request_payment_correction(uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.reverse_payment(uuid, text, uuid, bigint, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.resolve_payment_correction(uuid, text, uuid, bigint, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.preview_payment_refund(uuid, uuid, text, bigint, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.approve_payment_refund(uuid, text, uuid, text, bigint, text, text, text, uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.get_student_account_summary(uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function public.get_receipt_snapshot(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_payment_history(uuid, uuid, integer, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_student_fee_statement(uuid, uuid, date, date, boolean, date) from public, anon, authenticated, service_role;
revoke all on function public.get_financial_reconciliation(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function public.get_receipt_share_payload(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_pending_reminder_payload(uuid, uuid, date) from public, anon, authenticated, service_role;

grant execute on function public.upsert_institute_receipt_profile(uuid, text, bigint, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.preview_payment_collection(uuid, uuid, jsonb, text, jsonb, boolean, boolean) to authenticated;
grant execute on function public.collect_payment(uuid, text, uuid, jsonb, text, jsonb, boolean, boolean, text, boolean, boolean, boolean, text, uuid) to authenticated;
grant execute on function public.request_payment_correction(uuid, text, uuid, text) to authenticated;
grant execute on function public.reverse_payment(uuid, text, uuid, bigint, text, text, text, boolean) to authenticated;
grant execute on function public.resolve_payment_correction(uuid, text, uuid, bigint, text, text, text, boolean) to authenticated;
grant execute on function public.preview_payment_refund(uuid, uuid, text, bigint, uuid, uuid) to authenticated;
grant execute on function public.approve_payment_refund(uuid, text, uuid, text, bigint, text, text, text, uuid, uuid, text, text, boolean) to authenticated;
grant execute on function public.get_student_account_summary(uuid, uuid, date) to authenticated;
grant execute on function public.get_receipt_snapshot(uuid, uuid) to authenticated;
grant execute on function public.get_payment_history(uuid, uuid, integer, timestamptz, uuid) to authenticated;
grant execute on function public.get_student_fee_statement(uuid, uuid, date, date, boolean, date) to authenticated;
grant execute on function public.get_financial_reconciliation(uuid, date, date) to authenticated;
grant execute on function public.get_receipt_share_payload(uuid, uuid) to authenticated;
grant execute on function public.get_pending_reminder_payload(uuid, uuid, date) to authenticated;
