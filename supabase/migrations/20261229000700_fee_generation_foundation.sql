-- Phase 06B.1 — Real Financial Database & Fee Generation Engine
-- Numbered 20261229000700 to sit after:
--   20261224000100_foundation.sql
--   20261224000200_admissions_and_terms.sql
--   20261224000300_onboarding.sql
--   (20261224000400_account_settings.sql reserved by pending PR #10)
--   20261226000500_classes_batches_foundation.sql
--   20261228000600_student_lifecycle.sql
--
-- Approved subscription limits (unchanged from 000100):
--   Free = 49, Starter = 250, Growth = 750 active students.
-- Does NOT implement payment recording, receipt issuance, refunds, or cron schedulers (Phase 06B.2).
-- All monetary values are stored and computed strictly as integer paise (bigint/integer).

-- ---------------------------------------------------------------------------
-- 1. Pure integer-paise arithmetic, calendar & hashing helpers (IMMUTABLE)
-- ---------------------------------------------------------------------------
create function fee_private.round_half_up_div(num bigint, den bigint) returns bigint
language sql immutable strict set search_path = '' as $$
  select case
    when den <= 0 or num <= 0 then 0::bigint
    else (num / den) + case when (num % den) * 2 >= den then 1::bigint else 0::bigint end
  end
$$;

create function fee_private.days_in_month(yr integer, mo integer) returns integer
language sql immutable strict set search_path = '' as $$
  select case
    when mo = 2 then
      case when (yr % 4 = 0 and yr % 100 <> 0) or (yr % 400 = 0) then 29 else 28 end
    when mo in (4, 6, 9, 11) then 30
    else 31
  end
$$;

create function fee_private.valid_period_month(ym text) returns boolean
language sql immutable set search_path = '' as $$
  select ym is not null
    and ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    and substring(ym, 1, 4)::integer between 2000 and 2199
$$;

create function fee_private.month_start(ym text) returns date
language plpgsql immutable strict set search_path = '' as $$
begin
  if not fee_private.valid_period_month(ym) then
    raise exception 'Invalid period month (expected YYYY-MM)' using errcode = '22023';
  end if;
  return make_date(substring(ym, 1, 4)::integer, substring(ym, 6, 2)::integer, 1);
end $$;

create function fee_private.month_end(ym text) returns date
language plpgsql immutable strict set search_path = '' as $$
declare
  v_y integer;
  v_m integer;
begin
  if not fee_private.valid_period_month(ym) then
    raise exception 'Invalid period month (expected YYYY-MM)' using errcode = '22023';
  end if;
  v_y := substring(ym, 1, 4)::integer;
  v_m := substring(ym, 6, 2)::integer;
  return make_date(v_y, v_m, fee_private.days_in_month(v_y, v_m));
end $$;

create function fee_private.indian_financial_year(d date) returns text
language sql immutable strict set search_path = '' as $$
  select case
    when extract(month from d)::integer >= 4 then
      format('%s-%s', extract(year from d)::integer, lpad(((extract(year from d)::integer + 1) % 100)::text, 2, '0'))
    else
      format('%s-%s', extract(year from d)::integer - 1, lpad((extract(year from d)::integer % 100)::text, 2, '0'))
  end
$$;

create function fee_private.billing_due_date(ym text, due_day integer) returns date
language plpgsql immutable strict set search_path = '' as $$
declare
  v_y integer;
  v_m integer;
  v_d integer;
begin
  if not fee_private.valid_period_month(ym) then
    raise exception 'Invalid period month (expected YYYY-MM)' using errcode = '22023';
  end if;
  v_y := substring(ym, 1, 4)::integer;
  v_m := substring(ym, 6, 2)::integer;
  v_d := greatest(1, least(due_day, fee_private.days_in_month(v_y, v_m)));
  return make_date(v_y, v_m, v_d);
end $$;

create function fee_private.calc_concession_paise(base_paise bigint, kind text, val bigint) returns bigint
language sql immutable strict set search_path = '' as $$
  select case
    when base_paise <= 0 then 0::bigint
    when kind = 'full_scholarship' then base_paise
    when kind = 'fixed' then least(base_paise, greatest(0::bigint, val))
    when kind = 'percent' then least(base_paise, fee_private.round_half_up_div(base_paise * least(10000::bigint, greatest(0::bigint, val)), 10000::bigint))
    else 0::bigint
  end
$$;

-- Non-compounding linear late fee formula mirroring src/lib/fee-math.ts.
create function fee_private.calc_late_fee_paise(
  original_paise bigint,
  discount_paise bigint,
  waiver_paise bigint,
  paid_before_late_paise bigint,
  due_date date,
  as_of date,
  enabled boolean,
  grace_days integer,
  mode text,
  amount_paise bigint,
  max_cap_paise bigint,
  apply_on_partial boolean
) returns bigint
language plpgsql immutable set search_path = '' as $$
declare
  v_net_base bigint := greatest(0::bigint, coalesce(original_paise, 0) - coalesce(discount_paise, 0) - coalesce(waiver_paise, 0));
  v_raw_days integer;
  v_chargeable integer;
  v_raw_fee bigint;
begin
  if v_net_base = 0 or coalesce(paid_before_late_paise, 0) >= v_net_base then
    return 0;
  end if;
  if not coalesce(enabled, false) or as_of is null or due_date is null or as_of <= due_date then
    return 0;
  end if;
  if not coalesce(apply_on_partial, true) and coalesce(paid_before_late_paise, 0) > 0 then
    return 0;
  end if;
  v_raw_days := (as_of - due_date);
  v_chargeable := v_raw_days - greatest(0, coalesce(grace_days, 0));
  if v_chargeable <= 0 then
    return 0;
  end if;
  v_raw_fee := case
    when mode = 'fixed' then greatest(0::bigint, coalesce(amount_paise, 0))
    else greatest(0::bigint, coalesce(amount_paise, 0)) * v_chargeable::bigint
  end;
  if coalesce(max_cap_paise, 0) > 0 then
    return least(v_raw_fee, max_cap_paise);
  end if;
  return v_raw_fee;
end $$;

create function fee_private.financial_payload_hash(payload jsonb) returns text
language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(payload::text, 'UTF8')), 'hex')
$$;

revoke all on function fee_private.round_half_up_div(bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function fee_private.days_in_month(integer, integer) from public, anon, authenticated, service_role;
revoke all on function fee_private.valid_period_month(text) from public, anon, authenticated, service_role;
revoke all on function fee_private.month_start(text) from public, anon, authenticated, service_role;
revoke all on function fee_private.month_end(text) from public, anon, authenticated, service_role;
revoke all on function fee_private.indian_financial_year(date) from public, anon, authenticated, service_role;
revoke all on function fee_private.billing_due_date(text, integer) from public, anon, authenticated, service_role;
revoke all on function fee_private.calc_concession_paise(bigint, text, bigint) from public, anon, authenticated, service_role;
revoke all on function fee_private.calc_late_fee_paise(bigint, bigint, bigint, bigint, date, date, boolean, integer, text, bigint, bigint, boolean) from public, anon, authenticated, service_role;
revoke all on function fee_private.financial_payload_hash(jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Preflight compatibility checks (never alter/delete legacy records)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.classes where monthly_fee_paise is not null and monthly_fee_paise < 0) then
    raise exception 'Preflight failed: negative classes.monthly_fee_paise detected';
  end if;
  if exists (select 1 from public.batches where monthly_fee_paise is not null and monthly_fee_paise < 0) then
    raise exception 'Preflight failed: negative batches.monthly_fee_paise detected';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Financial tables (strictly tenant-scoped, integer paise, RLS enabled)
-- ---------------------------------------------------------------------------

-- Enable strict 4-column hierarchy FK from fee_charges -> batches.
alter table public.batches
  add constraint batches_hierarchy_key unique (institute_id, session_id, class_id, id);

-- 3a. Fee categories (built-in + institute custom)
create table public.fee_categories (
  institute_id uuid not null references public.institutes,
  code text not null check (code ~ '^[a-z0-9][a-z0-9_]{1,39}$'),
  name text not null check (length(fee_private.normalize_label(name)) between 2 and 60),
  frequency text not null check (frequency in ('monthly', 'one_time', 'occasional')),
  is_custom boolean not null default false,
  status text not null default 'active' check (status in ('active', 'archived')),
  archived_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, code),
  check ((status = 'archived') = (archived_at is not null))
);
create unique index fee_categories_unique_name
  on public.fee_categories (institute_id, fee_private.normalize_label(name));

-- 3b. Institute billing settings (one row per institute, versioned)
create table public.institute_billing_settings (
  institute_id uuid primary key references public.institutes,
  generation_mode text not null default 'manual' check (generation_mode in ('manual', 'automatic')),
  billing_cycle text not null default 'calendar_month' check (billing_cycle in ('calendar_month', 'anniversary')),
  first_month_mode text not null default 'pro_rata' check (first_month_mode in ('full', 'pro_rata', 'next_month')),
  free_last_n_days integer not null default 0 check (free_last_n_days between 0 and 28),
  due_day integer not null default 10 check (due_day between 1 and 28),
  advance_discount_min_months integer not null default 0 check (advance_discount_min_months between 0 and 24),
  advance_discount_bps integer not null default 0 check (advance_discount_bps between 0 and 10000),
  version bigint not null default 1 check (version >= 1),
  updated_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

-- 3c. Versioned, append-only late fee policies (default OFF)
create table public.late_fee_policies (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  policy_version integer not null check (policy_version >= 1),
  enabled boolean not null default false,
  due_day integer not null default 10 check (due_day between 1 and 28),
  grace_days integer not null default 0 check (grace_days between 0 and 60),
  mode text not null default 'fixed' check (mode in ('fixed', 'daily')),
  amount_paise bigint not null default 0 check (amount_paise >= 0),
  max_cap_paise bigint not null default 0 check (max_cap_paise >= 0),
  apply_on_partial_balance boolean not null default true,
  effective_from date not null check (isfinite(effective_from)),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  unique (institute_id, policy_version)
);
create index late_fee_policies_latest
  on public.late_fee_policies (institute_id, effective_from desc, policy_version desc);

-- 3d. Effective-dated fee rules (student -> batch -> class priority)
create table public.fee_rules (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  category_code text not null,
  scope text not null check (scope in ('class', 'batch', 'student')),
  class_id uuid,
  batch_id uuid,
  student_id uuid,
  amount_paise bigint not null check (amount_paise >= 0),
  effective_from date not null check (isfinite(effective_from)),
  note text check (note is null or length(note) <= 240),
  status text not null default 'active' check (status in ('active', 'retired')),
  retired_on date check (retired_on is null or isfinite(retired_on)),
  version bigint not null default 1 check (version >= 1),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, category_code) references public.fee_categories (institute_id, code),
  foreign key (institute_id, class_id) references public.classes (institute_id, id),
  foreign key (institute_id, batch_id) references public.batches (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  check (
    (scope = 'class' and class_id is not null and batch_id is null and student_id is null)
    or (scope = 'batch' and batch_id is not null and class_id is null and student_id is null)
    or (scope = 'student' and student_id is not null and class_id is null and batch_id is null)
  ),
  check ((status = 'retired') = (retired_on is not null)),
  check (retired_on is null or retired_on >= effective_from)
);
create index fee_rules_lookup
  on public.fee_rules (institute_id, category_code, scope, effective_from desc, created_at desc);
create index fee_rules_by_student on public.fee_rules (institute_id, student_id) where student_id is not null;
create index fee_rules_by_batch on public.fee_rules (institute_id, batch_id) where batch_id is not null;
create index fee_rules_by_class on public.fee_rules (institute_id, class_id) where class_id is not null;

-- 3e. Student concessions & scholarships (overlap-checked under tenant lock)
create table public.student_concessions (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  student_id uuid not null,
  category_code text, -- null means applies to all categories
  kind text not null check (kind in ('fixed', 'percent', 'full_scholarship')),
  value bigint not null check (value >= 0),
  label text not null check (length(btrim(label)) between 2 and 80),
  reason text not null check (length(btrim(reason)) between 2 and 240),
  effective_from date not null check (isfinite(effective_from)),
  expires_on date check (expires_on is null or (isfinite(expires_on) and expires_on >= effective_from)),
  source text not null default 'manual' check (source in ('manual', 'sibling_suggestion', 'agreement')),
  status text not null default 'active' check (status in ('pending_approval', 'active', 'rejected', 'expired')),
  approved_by uuid,
  approved_at timestamptz,
  version bigint not null default 1 check (version >= 1),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, category_code) references public.fee_categories (institute_id, code),
  check (
    (kind = 'full_scholarship' and value = 0)
    or (kind = 'percent' and value between 1 and 10000)
    or (kind = 'fixed' and value > 0)
  ),
  check (status <> 'active' or approved_by is not null)
);
create index student_concessions_lookup
  on public.student_concessions (institute_id, student_id, status, effective_from desc);

-- 3f. Fee generation runs (manual & automatic auditability + recovery)
create table public.fee_generation_runs (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  period_month text not null check (fee_private.valid_period_month(period_month)),
  mode text not null check (mode in ('manual', 'automatic')),
  scope_type text not null check (scope_type in ('institute', 'session', 'class', 'batch', 'student')),
  scope_id uuid,
  status text not null check (status in ('running', 'completed', 'failed')),
  preview_hash text not null,
  eligible_count integer not null default 0 check (eligible_count >= 0),
  existing_count integer not null default 0 check (existing_count >= 0),
  generated_count integer not null default 0 check (generated_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  missing_config_count integer not null default 0 check (missing_config_count >= 0),
  gross_paise bigint not null default 0 check (gross_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  waiver_paise bigint not null default 0 check (waiver_paise >= 0),
  net_paise bigint not null default 0 check (net_paise >= 0),
  error_summary text,
  started_by uuid,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  primary key (institute_id, id),
  check ((scope_type = 'institute') = (scope_id is null))
);
create index fee_generation_runs_by_period
  on public.fee_generation_runs (institute_id, period_month desc, started_at desc);

-- 3g. Permanent fee charges (never deleted; original_paise & provenance immutable)
create table public.fee_charges (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  student_id uuid not null,
  session_id uuid not null,
  class_id uuid not null,
  batch_id uuid not null,
  category_code text not null,
  charge_kind text not null check (charge_kind in ('recurring_tuition', 'registration', 'one_time')),
  period_month text not null check (fee_private.valid_period_month(period_month)),
  description text not null check (length(btrim(description)) between 2 and 160),
  due_date date not null check (isfinite(due_date)),
  original_paise bigint not null check (original_paise >= 0),
  concession_id uuid,
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  waiver_paise bigint not null default 0 check (waiver_paise >= 0),
  fee_rule_id uuid,
  fee_source text not null check (fee_source in ('student_rule', 'batch_rule', 'batch_default', 'class_rule', 'class_default', 'explicit_one_time', 'explicit_zero')),
  generation_run_id uuid,
  billing_snapshot jsonb not null default '{}'::jsonb,
  late_fee_policy_id uuid,
  late_fee_policy_snapshot jsonb,
  assessed_late_paise bigint check (assessed_late_paise is null or assessed_late_paise >= 0),
  late_fee_assessed_at timestamptz,
  late_fee_waived_paise bigint not null default 0 check (late_fee_waived_paise >= 0),
  paid_principal_paise bigint not null default 0 check (paid_principal_paise >= 0),
  paid_late_paise bigint not null default 0 check (paid_late_paise >= 0),
  is_future boolean not null default false,
  version bigint not null default 1 check (version >= 1),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id),
  foreign key (institute_id, session_id, class_id) references public.classes (institute_id, session_id, id),
  foreign key (institute_id, session_id, class_id, batch_id) references public.batches (institute_id, session_id, class_id, id),
  foreign key (institute_id, category_code) references public.fee_categories (institute_id, code),
  foreign key (institute_id, concession_id) references public.student_concessions (institute_id, id),
  foreign key (institute_id, fee_rule_id) references public.fee_rules (institute_id, id),
  foreign key (institute_id, generation_run_id) references public.fee_generation_runs (institute_id, id),
  foreign key (institute_id, late_fee_policy_id) references public.late_fee_policies (institute_id, id),
  check (discount_paise + waiver_paise <= original_paise),
  check (paid_principal_paise <= original_paise - discount_paise - waiver_paise),
  check (assessed_late_paise is not null or (late_fee_waived_paise = 0 and paid_late_paise = 0)),
  check (assessed_late_paise is null or late_fee_waived_paise + paid_late_paise <= assessed_late_paise)
);
-- Duplicate prevention across overlapping/concurrent runs.
create unique index fee_charges_unique_monthly
  on public.fee_charges (institute_id, student_id, category_code, period_month)
  where charge_kind = 'recurring_tuition';
create unique index fee_charges_unique_registration
  on public.fee_charges (institute_id, student_id, category_code)
  where charge_kind = 'registration';
create index fee_charges_by_student_period
  on public.fee_charges (institute_id, student_id, period_month, id);
create index fee_charges_by_period_batch
  on public.fee_charges (institute_id, period_month, batch_id);

-- 3h. Append-only selected-month / category waivers (internal notes Admin-only)
create table public.fee_waivers (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  charge_id uuid not null,
  student_id uuid not null,
  period_month text not null check (fee_private.valid_period_month(period_month)),
  kind text not null check (kind in ('full', 'partial')),
  amount_paise bigint not null check (amount_paise > 0),
  reason_code text not null check (reason_code in ('approved_absence', 'medical_leave', 'financial_hardship', 'custom')),
  internal_reason_note text not null check (length(btrim(internal_reason_note)) between 2 and 240),
  parent_label text not null default 'Approved waiver' check (length(btrim(parent_label)) between 2 and 80),
  approved_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, charge_id) references public.fee_charges (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id)
);
create index fee_waivers_by_charge on public.fee_waivers (institute_id, charge_id);

-- 3i. Append-only assessed late-fee waivers (internal notes Admin-only)
create table public.late_fee_waivers (
  institute_id uuid not null references public.institutes,
  id uuid not null default gen_random_uuid(),
  charge_id uuid not null,
  student_id uuid not null,
  assessed_late_paise bigint not null check (assessed_late_paise > 0),
  amount_paise bigint not null check (amount_paise > 0 and amount_paise <= assessed_late_paise),
  internal_reason_note text not null check (length(btrim(internal_reason_note)) between 2 and 240),
  parent_label text not null default 'Late fee waiver' check (length(btrim(parent_label)) between 2 and 80),
  approved_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, id),
  foreign key (institute_id, charge_id) references public.fee_charges (institute_id, id),
  foreign key (institute_id, student_id) references public.students (institute_id, id)
);
create index late_fee_waivers_by_charge on public.late_fee_waivers (institute_id, charge_id);

-- 3j. Append-only non-PII financial audit logs (Admin-only SELECT)
create table public.financial_audit_logs (
  id bigint generated always as identity primary key,
  institute_id uuid not null references public.institutes,
  actor_id uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  entity text not null,
  record_id uuid,
  operation text not null,
  summary jsonb not null default '{}'::jsonb
);
create index financial_audit_by_institute on public.financial_audit_logs (institute_id, id desc);

-- 3k. Private tenant-scoped financial idempotency store (unexposed schema)
create table fee_private.financial_idempotency_requests (
  institute_id uuid not null references public.institutes,
  request_key text not null check (length(btrim(request_key)) between 8 and 128),
  operation text not null check (operation in (
    'upsert_fee_category',
    'upsert_billing_settings',
    'set_late_fee_policy',
    'upsert_fee_rule',
    'create_student_concession',
    'set_student_concession_status',
    'create_one_time_charge',
    'execute_monthly_fee_generation',
    'grant_fee_waiver',
    'grant_late_fee_waiver'
  )),
  payload_hash text not null,
  actor_id uuid not null,
  response_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  primary key (institute_id, request_key)
);
alter table fee_private.financial_idempotency_requests enable row level security;
revoke all on fee_private.financial_idempotency_requests from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Immutability guards, append-only triggers & RLS/grants (zero direct DML)
-- ---------------------------------------------------------------------------
create function fee_private.financial_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Financial record is append-only' using errcode = '42501';
end $$;

create function fee_private.guard_fee_charge_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Fee charges cannot be deleted' using errcode = '42501';
  end if;
  if new.id is distinct from old.id
     or new.institute_id is distinct from old.institute_id
     or new.student_id is distinct from old.student_id
     or new.session_id is distinct from old.session_id
     or new.class_id is distinct from old.class_id
     or new.batch_id is distinct from old.batch_id
     or new.category_code is distinct from old.category_code
     or new.charge_kind is distinct from old.charge_kind
     or new.period_month is distinct from old.period_month
     or new.due_date is distinct from old.due_date
     or new.original_paise is distinct from old.original_paise
     or new.fee_rule_id is distinct from old.fee_rule_id
     or new.fee_source is distinct from old.fee_source
     or new.generation_run_id is distinct from old.generation_run_id
     or new.billing_snapshot is distinct from old.billing_snapshot
     or new.late_fee_policy_id is distinct from old.late_fee_policy_id
     or new.late_fee_policy_snapshot is distinct from old.late_fee_policy_snapshot
     or (old.assessed_late_paise is not null and new.assessed_late_paise is distinct from old.assessed_late_paise)
     or (old.late_fee_assessed_at is not null and new.late_fee_assessed_at is distinct from old.late_fee_assessed_at) then
    raise exception 'Historical fee charge fields are immutable' using errcode = '23514';
  end if;
  new.version := old.version + 1;
  return new;
end $$;

create function fee_private.check_concession_overlap() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status <> 'active' then
    return new;
  end if;
  if exists (
    select 1 from public.student_concessions c
    where c.institute_id = new.institute_id
      and c.student_id = new.student_id
      and c.id <> new.id
      and c.status = 'active'
      and (c.category_code is null or new.category_code is null or c.category_code = new.category_code)
      and new.effective_from <= coalesce(c.expires_on, date '9999-12-31')
      and c.effective_from <= coalesce(new.expires_on, date '9999-12-31')
  ) then
    raise exception 'Overlapping active concession exists for this student and category' using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function fee_private.financial_append_only() from public, anon, authenticated, service_role;
revoke all on function fee_private.guard_fee_charge_update() from public, anon, authenticated, service_role;
revoke all on function fee_private.check_concession_overlap() from public, anon, authenticated, service_role;

create trigger late_fee_policies_append_only before update or delete on public.late_fee_policies
  for each row execute function fee_private.financial_append_only();
create trigger fee_waivers_append_only before update or delete on public.fee_waivers
  for each row execute function fee_private.financial_append_only();
create trigger late_fee_waivers_append_only before update or delete on public.late_fee_waivers
  for each row execute function fee_private.financial_append_only();
create trigger financial_audit_append_only before update or delete on public.financial_audit_logs
  for each row execute function fee_private.financial_append_only();
create trigger fee_charges_immutable before update or delete on public.fee_charges
  for each row execute function fee_private.guard_fee_charge_update();
create trigger student_concessions_no_overlap before insert or update on public.student_concessions
  for each row execute function fee_private.check_concession_overlap();

-- Lock down ALL financial tables: zero direct INSERT/UPDATE/DELETE for authenticated/anon/service_role.
do $$
declare
  t text;
begin
  foreach t in array array[
    'fee_categories',
    'institute_billing_settings',
    'late_fee_policies',
    'fee_rules',
    'student_concessions',
    'fee_generation_runs',
    'fee_charges',
    'fee_waivers',
    'late_fee_waivers',
    'financial_audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on sequence public.financial_audit_logs_id_seq from public, anon, authenticated, service_role;

-- Active members (Admin & Accountant) may read non-sensitive fee configuration & charges.
-- Sensitive tables (waiver internal notes, concessions reasons, generation runs, audit logs) are Admin-only.
grant select on public.fee_categories, public.institute_billing_settings, public.late_fee_policies,
  public.fee_rules, public.fee_charges to authenticated;
grant select on public.student_concessions, public.fee_generation_runs, public.fee_waivers,
  public.late_fee_waivers, public.financial_audit_logs to authenticated;

create policy read_member on public.fee_categories for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.institute_billing_settings for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.late_fee_policies for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.fee_rules for select to authenticated using (fee_private.member(institute_id));
create policy read_member on public.fee_charges for select to authenticated using (fee_private.member(institute_id));

create policy read_admin on public.student_concessions for select to authenticated using (fee_private.member(institute_id, true));
create policy read_admin on public.fee_generation_runs for select to authenticated using (fee_private.member(institute_id, true));
create policy read_admin on public.fee_waivers for select to authenticated using (fee_private.member(institute_id, true));
create policy read_admin on public.late_fee_waivers for select to authenticated using (fee_private.member(institute_id, true));
create policy read_admin on public.financial_audit_logs for select to authenticated using (fee_private.member(institute_id, true));

-- ---------------------------------------------------------------------------
-- 5. Internal idempotency, defaults, historical batch & fee resolution helpers
-- ---------------------------------------------------------------------------
create function fee_private.check_financial_idempotency(
  p_institute_id uuid,
  p_request_key text,
  p_operation text,
  p_payload_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text := btrim(coalesce(p_request_key, ''));
  v_row fee_private.financial_idempotency_requests;
begin
  if v_key ~ '[[:space:]]' or length(v_key) < 8 or length(v_key) > 128 then
    raise exception 'Request key must be between 8 and 128 characters' using errcode = '22023';
  end if;
  select * into v_row
  from fee_private.financial_idempotency_requests
  where institute_id = p_institute_id and request_key = v_key;
  if not found then
    return null;
  end if;
  if v_row.actor_id is distinct from auth.uid() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if v_row.operation <> p_operation or v_row.payload_hash <> p_payload_hash then
    raise exception 'Idempotency key reused with conflicting payload' using errcode = '22023';
  end if;
  return jsonb_build_object('replayed', true) || v_row.response_summary;
end $$;

create function fee_private.record_financial_idempotency(
  p_institute_id uuid,
  p_request_key text,
  p_operation text,
  p_payload_hash text,
  p_summary jsonb
) returns jsonb
language plpgsql set search_path = '' as $$
begin
  insert into fee_private.financial_idempotency_requests (
    institute_id, request_key, operation, payload_hash, actor_id, response_summary
  ) values (
    p_institute_id, btrim(p_request_key), p_operation, p_payload_hash, auth.uid(), coalesce(p_summary, '{}'::jsonb)
  );
  return jsonb_build_object('replayed', false) || coalesce(p_summary, '{}'::jsonb);
end $$;

create function fee_private.log_financial_audit(
  p_institute_id uuid,
  p_entity text,
  p_record_id uuid,
  p_operation text,
  p_summary jsonb
) returns void
language sql set search_path = '' as $$
  insert into public.financial_audit_logs (institute_id, actor_id, entity, record_id, operation, summary)
  values (p_institute_id, auth.uid(), p_entity, p_record_id, p_operation, coalesce(p_summary, '{}'::jsonb));
$$;

create function fee_private.ensure_default_fee_categories(p_institute_id uuid) returns void
language sql set search_path = '' as $$
  insert into public.fee_categories (institute_id, code, name, frequency, is_custom, status)
  values
    (p_institute_id, 'tuition', 'Monthly Tuition', 'monthly', false, 'active'),
    (p_institute_id, 'registration', 'Registration Fee', 'one_time', false, 'active'),
    (p_institute_id, 'admission', 'Admission Fee', 'one_time', false, 'active'),
    (p_institute_id, 'exam', 'Examination Fee', 'occasional', false, 'active'),
    (p_institute_id, 'transport', 'Transport Fee', 'monthly', false, 'active'),
    (p_institute_id, 'sports_kit', 'Sports Kit Fee', 'occasional', false, 'active')
  on conflict (institute_id, code) do nothing;
$$;

create function fee_private.current_late_fee_policy(p_institute_id uuid, p_as_of date)
returns public.late_fee_policies
language sql stable set search_path = '' as $$
  select p.*
  from public.late_fee_policies p
  where p.institute_id = p_institute_id
    and p.effective_from <= p_as_of
  order by p.effective_from desc, p.policy_version desc
  limit 1;
$$;

-- Resolves the student's effective batch for a billing period using append-only enrollment history.
-- Mid-month transfer rule: if a student transfers on 15 Jan, January retains the original batch
-- and February uses the new batch — even when January fees are generated after 15 Jan.
-- Never fabricates missing historical movement dates.
create function fee_private.effective_batch_for_period(
  p_institute_id uuid,
  p_student_id uuid,
  p_period_month text,
  p_fallback_batch_id uuid
) returns table (batch_id uuid, history_source text)
language sql stable set search_path = '' as $$
  with bounds as (
    select fee_private.month_start(p_period_month) as p_start,
           fee_private.month_end(p_period_month) as p_end
  ),
  at_start_event as (
    select e.event_type, e.to_batch_id
    from public.student_enrollment_events e, bounds b
    where e.institute_id = p_institute_id
      and e.student_id = p_student_id
      and e.effective_date is not null
      and e.effective_date <= b.p_start
      and e.event_type in ('admitted', 'transferred', 'deactivated', 'reactivated')
    order by e.effective_date desc, e.id desc
    limit 1
  ),
  at_start as (
    -- Only treat the start-of-month batch as active if the latest event <= p_start
    -- was NOT a deactivation (so deactivation -> mid-month reactivation uses the new batch).
    select to_batch_id as b_id, 'event_at_start'::text as src
    from at_start_event
    where event_type <> 'deactivated' and to_batch_id is not null
  ),
  in_month as (
    select
      case
        when e.event_type = 'transferred' and e.from_batch_id is not null then e.from_batch_id
        when e.event_type = 'deactivated' and e.from_batch_id is not null then e.from_batch_id
        else e.to_batch_id
      end as b_id,
      case
        when e.event_type = 'transferred' then 'mid_month_transfer_origin'::text
        else 'first_event_in_month'::text
      end as src
    from public.student_enrollment_events e, bounds b
    where e.institute_id = p_institute_id
      and e.student_id = p_student_id
      and e.effective_date is not null
      and e.effective_date between b.p_start + 1 and b.p_end
    order by e.effective_date asc, e.id asc
    limit 1
  ),
  baseline as (
    select e.to_batch_id as b_id, 'baseline_event'::text as src
    from public.student_enrollment_events e
    where e.institute_id = p_institute_id
      and e.student_id = p_student_id
      and e.event_type = 'baseline'
      and e.to_batch_id is not null
    order by e.id desc
    limit 1
  )
  select coalesce((select b_id from at_start), (select b_id from in_month), (select b_id from baseline), p_fallback_batch_id),
         coalesce((select src from at_start), (select src from in_month), (select src from baseline), 'current_batch_fallback');
$$;

-- Resolves effective fee using approved priority:
--   student rule -> batch rule -> batch default (tuition) -> class rule -> class default (tuition)
-- Explicit 0 is returned cleanly as amount_paise = 0; missing config returns found = false.
create function fee_private.resolve_effective_fee(
  p_institute_id uuid,
  p_category_code text,
  p_student_id uuid,
  p_batch_id uuid,
  p_class_id uuid,
  p_effective_date date
) returns table (
  found boolean,
  amount_paise bigint,
  fee_rule_id uuid,
  fee_source text
)
language plpgsql stable set search_path = '' as $$
declare
  v_rule_id uuid;
  v_amt bigint;
  v_batch_default integer;
  v_class_default integer;
begin
  -- 1. Student agreement rule
  select r.id, r.amount_paise into v_rule_id, v_amt
  from public.fee_rules r
  where r.institute_id = p_institute_id
    and r.category_code = p_category_code
    and r.scope = 'student'
    and r.student_id = p_student_id
    and (r.status = 'active' or (r.status = 'retired' and r.retired_on > p_effective_date))
    and r.effective_from <= p_effective_date
  order by r.effective_from desc, r.created_at desc, r.id desc
  limit 1;
  if found then
    return query select true, v_amt, v_rule_id, case when v_amt = 0 then 'explicit_zero' else 'student_rule' end;
    return;
  end if;

  -- 2. Batch override rule
  select r.id, r.amount_paise into v_rule_id, v_amt
  from public.fee_rules r
  where r.institute_id = p_institute_id
    and r.category_code = p_category_code
    and r.scope = 'batch'
    and r.batch_id = p_batch_id
    and (r.status = 'active' or (r.status = 'retired' and r.retired_on > p_effective_date))
    and r.effective_from <= p_effective_date
  order by r.effective_from desc, r.created_at desc, r.id desc
  limit 1;
  if found then
    return query select true, v_amt, v_rule_id, case when v_amt = 0 then 'explicit_zero' else 'batch_rule' end;
    return;
  end if;

  -- 2b. Existing batches.monthly_fee_paise default (tuition only, never treats NULL as 0)
  if p_category_code = 'tuition' then
    select b.monthly_fee_paise into v_batch_default
    from public.batches b
    where b.institute_id = p_institute_id and b.id = p_batch_id;
    if v_batch_default is not null then
      return query select true, v_batch_default::bigint, null::uuid,
        case when v_batch_default = 0 then 'explicit_zero' else 'batch_default' end;
      return;
    end if;
  end if;

  -- 3. Class rule
  select r.id, r.amount_paise into v_rule_id, v_amt
  from public.fee_rules r
  where r.institute_id = p_institute_id
    and r.category_code = p_category_code
    and r.scope = 'class'
    and r.class_id = p_class_id
    and (r.status = 'active' or (r.status = 'retired' and r.retired_on > p_effective_date))
    and r.effective_from <= p_effective_date
  order by r.effective_from desc, r.created_at desc, r.id desc
  limit 1;
  if found then
    return query select true, v_amt, v_rule_id, case when v_amt = 0 then 'explicit_zero' else 'class_rule' end;
    return;
  end if;

  -- 3b. Existing classes.monthly_fee_paise default (tuition only)
  if p_category_code = 'tuition' then
    select c.monthly_fee_paise into v_class_default
    from public.classes c
    where c.institute_id = p_institute_id and c.id = p_class_id;
    if v_class_default is not null then
      return query select true, v_class_default::bigint, null::uuid,
        case when v_class_default = 0 then 'explicit_zero' else 'class_default' end;
      return;
    end if;
  end if;

  -- 4. Explicitly missing (never silently zero!)
  return query select false, null::bigint, null::uuid, null::text;
end $$;

-- Shared set-based preview builder (reused by both preview & execute inside the same tx).
create function fee_private.compute_monthly_tuition_plan(
  p_institute_id uuid,
  p_period_month text,
  p_scope_type text,
  p_scope_id uuid
) returns table (
  student_id uuid,
  student_code text,
  student_name text,
  session_id uuid,
  class_id uuid,
  batch_id uuid,
  history_source text,
  status text,          -- 'generate' | 'existing' | 'skipped' | 'missing_config'
  skip_reason text,
  due_date date,
  original_paise bigint,
  concession_id uuid,
  discount_paise bigint,
  waiver_paise bigint,
  net_paise bigint,
  fee_rule_id uuid,
  fee_source text,
  applied_rule text
)
language sql stable set search_path = '' as $$
  with params as (
    select
      fee_private.month_start(p_period_month) as p_start,
      fee_private.month_end(p_period_month) as p_end,
      coalesce(bs.billing_cycle, 'calendar_month') as billing_cycle,
      coalesce(bs.first_month_mode, 'pro_rata') as first_month_mode,
      coalesce(bs.free_last_n_days, 0) as free_last_n_days,
      coalesce(bs.due_day, 10) as due_day,
      fee_private.days_in_month(substring(p_period_month, 1, 4)::integer, substring(p_period_month, 6, 2)::integer) as dim
    from (select 1) _
    left join public.institute_billing_settings bs on bs.institute_id = p_institute_id
  ),
  scoped_students as (
    select s.id, s.student_id as code, s.name, s.admitted_on, s.active, s.batch_id as current_batch_id,
           eff.batch_id as eff_batch_id, eff.history_source,
           b.session_id, b.class_id
    from public.students s
    cross join lateral fee_private.effective_batch_for_period(p_institute_id, s.id, p_period_month, s.batch_id) eff
    join public.batches b on b.institute_id = p_institute_id and b.id = eff.batch_id
    where s.institute_id = p_institute_id
      and (
        p_scope_type = 'institute'
        or (p_scope_type = 'session' and b.session_id = p_scope_id)
        or (p_scope_type = 'class' and b.class_id = p_scope_id)
        or (p_scope_type = 'batch' and eff.batch_id = p_scope_id)
        or (p_scope_type = 'student' and s.id = p_scope_id)
      )
  ),
  evaluated as (
    select
      ss.id as student_id,
      ss.code as student_code,
      ss.name as student_name,
      ss.session_id,
      ss.class_id,
      ss.eff_batch_id as batch_id,
      ss.history_source,
      ss.admitted_on,
      ss.active,
      coalesce(st_start.event_type = 'deactivated', false)
        and not exists (
          select 1
          from public.student_enrollment_events e_react
          where e_react.institute_id = p_institute_id
            and e_react.student_id = ss.id
            and e_react.effective_date is not null
            and e_react.effective_date between p.p_start + 1 and p.p_end
            and e_react.event_type in ('admitted', 'reactivated')
        ) as inactive_full_period,
      p.p_start,
      p.p_end,
      p.dim,
      p.billing_cycle,
      p.first_month_mode,
      p.free_last_n_days,
      case
        when p.billing_cycle = 'anniversary' then
          fee_private.billing_due_date(p_period_month, extract(day from ss.admitted_on)::integer)
        else
          fee_private.billing_due_date(p_period_month, p.due_day)
      end as due_date,
      ex.id as existing_charge_id,
      ex.original_paise as existing_orig,
      ex.discount_paise as existing_disc,
      ex.waiver_paise as existing_waiv,
      fr.found as fee_found,
      fr.amount_paise as base_monthly_paise,
      fr.fee_rule_id,
      fr.fee_source,
      con.id as concession_id,
      con.kind as con_kind,
      con.value as con_value,
      (p.dim - extract(day from ss.admitted_on)::integer + 1) as billable_days
    from scoped_students ss
    cross join params p
    left join public.fee_charges ex
      on ex.institute_id = p_institute_id
     and ex.student_id = ss.id
     and ex.category_code = 'tuition'
     and ex.period_month = p_period_month
     and ex.charge_kind = 'recurring_tuition'
    left join lateral (
      select e.event_type
      from public.student_enrollment_events e
      where e.institute_id = p_institute_id
        and e.student_id = ss.id
        and e.effective_date is not null
        and e.effective_date <= p.p_start
        and e.event_type in ('admitted', 'transferred', 'deactivated', 'reactivated')
      order by e.effective_date desc, e.id desc
      limit 1
    ) st_start on true
    cross join lateral fee_private.resolve_effective_fee(
      p_institute_id, 'tuition', ss.id, ss.eff_batch_id, ss.class_id,
      greatest(p.p_start, ss.admitted_on)
    ) fr
    left join lateral (
      select c.id, c.kind, c.value
      from public.student_concessions c
      where c.institute_id = p_institute_id
        and c.student_id = ss.id
        and c.status = 'active'
        and (c.category_code is null or c.category_code = 'tuition')
        and c.effective_from <= case
          when p.billing_cycle = 'anniversary' then fee_private.billing_due_date(p_period_month, extract(day from ss.admitted_on)::integer)
          else fee_private.billing_due_date(p_period_month, p.due_day)
        end
        and coalesce(c.expires_on, date '9999-12-31') >= case
          when p.billing_cycle = 'anniversary' then fee_private.billing_due_date(p_period_month, extract(day from ss.admitted_on)::integer)
          else fee_private.billing_due_date(p_period_month, p.due_day)
        end
      order by (c.category_code is not null) desc, c.effective_from desc, c.created_at desc
      limit 1
    ) con on true
  ),
  computed as (
    select
      e.*,
      case
        when e.existing_charge_id is not null then 'existing'
        when not e.active then 'skipped'
        when e.inactive_full_period then 'skipped'
        when e.admitted_on > e.p_end then 'skipped'
        when not e.fee_found then 'missing_config'
        when e.admitted_on between e.p_start and e.p_end
             and e.free_last_n_days > 0
             and e.billable_days <= e.free_last_n_days then 'skipped'
        when e.admitted_on between e.p_start and e.p_end
             and e.first_month_mode = 'next_month' then 'skipped'
        else 'generate'
      end as status,
      case
        when e.existing_charge_id is not null then null
        when not e.active then 'inactive_student'
        when e.inactive_full_period then 'inactive_during_period'
        when e.admitted_on > e.p_end then 'not_yet_admitted'
        when not e.fee_found then 'missing_fee_configuration'
        when e.admitted_on between e.p_start and e.p_end
             and e.free_last_n_days > 0
             and e.billable_days <= e.free_last_n_days then 'free_last_n_days'
        when e.admitted_on between e.p_start and e.p_end
             and e.first_month_mode = 'next_month' then 'starts_next_month'
        else null
      end as skip_reason,
      case
        when e.existing_charge_id is not null then e.existing_orig
        when not e.fee_found then 0::bigint
        when e.admitted_on between e.p_start and e.p_end and e.first_month_mode = 'pro_rata' then
          fee_private.round_half_up_div(e.base_monthly_paise * e.billable_days::bigint, e.dim::bigint)
        else e.base_monthly_paise
      end as calc_orig,
      case
        when e.admitted_on between e.p_start and e.p_end and e.first_month_mode = 'pro_rata' then 'pro_rata'
        when e.admitted_on between e.p_start and e.p_end then 'full_first_month'
        else e.billing_cycle
      end as applied_rule
    from evaluated e
  )
  select
    c.student_id,
    c.student_code,
    c.student_name,
    c.session_id,
    c.class_id,
    c.batch_id,
    c.history_source,
    c.status,
    c.skip_reason,
    c.due_date,
    case when c.status in ('generate', 'existing') then c.calc_orig else 0::bigint end as original_paise,
    case when c.status = 'generate' then c.concession_id else null::uuid end as concession_id,
    case
      when c.status = 'existing' then c.existing_disc
      when c.status = 'generate' and c.concession_id is not null then
        fee_private.calc_concession_paise(c.calc_orig, c.con_kind, c.con_value)
      else 0::bigint
    end as discount_paise,
    case when c.status = 'existing' then c.existing_waiv else 0::bigint end as waiver_paise,
    case
      when c.status = 'existing' then greatest(0::bigint, c.existing_orig - c.existing_disc - c.existing_waiv)
      when c.status = 'generate' then greatest(0::bigint, c.calc_orig - case when c.concession_id is not null then fee_private.calc_concession_paise(c.calc_orig, c.con_kind, c.con_value) else 0::bigint end)
      else 0::bigint
    end as net_paise,
    c.fee_rule_id,
    c.fee_source,
    c.applied_rule
  from computed c
  order by c.student_id asc;
$$;

revoke all on function fee_private.check_financial_idempotency(uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function fee_private.record_financial_idempotency(uuid, text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function fee_private.log_financial_audit(uuid, text, uuid, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function fee_private.ensure_default_fee_categories(uuid) from public, anon, authenticated, service_role;
revoke all on function fee_private.current_late_fee_policy(uuid, date) from public, anon, authenticated, service_role;
revoke all on function fee_private.effective_batch_for_period(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function fee_private.resolve_effective_fee(uuid, text, uuid, uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function fee_private.compute_monthly_tuition_plan(uuid, text, text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Admin configuration RPCs (all SECURITY DEFINER, empty search_path, locked)
-- ---------------------------------------------------------------------------
create function public.upsert_fee_category(
  p_institute_id uuid,
  p_request_key text,
  p_code text,
  p_name text,
  p_frequency text,
  p_status text default 'active'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_hash text;
  v_cached jsonb;
  v_row public.fee_categories;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'code', v_code, 'name', v_name, 'frequency', p_frequency, 'status', p_status
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'upsert_fee_category', v_hash);
  if v_cached is not null then return v_cached; end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  if p_status is null or p_status not in ('active', 'archived') then
    raise exception 'Invalid category status' using errcode = '22023';
  end if;

  insert into public.fee_categories (institute_id, code, name, frequency, is_custom, status, archived_at)
  values (
    p_institute_id, v_code, v_name, p_frequency,
    v_code not in ('tuition','registration','admission','exam','transport','sports_kit'),
    p_status, case when p_status = 'archived' then clock_timestamp() else null end
  )
  on conflict (institute_id, code) do update set
    name = excluded.name,
    frequency = excluded.frequency,
    status = excluded.status,
    archived_at = case when excluded.status = 'archived' then coalesce(public.fee_categories.archived_at, clock_timestamp()) else null end,
    updated_at = clock_timestamp()
  returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'fee_categories', null, 'UPSERT',
    jsonb_build_object('code', v_row.code, 'frequency', v_row.frequency, 'status', v_row.status));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'upsert_fee_category', v_hash,
    jsonb_build_object('category', to_jsonb(v_row)));
end $$;

create function public.upsert_billing_settings(
  p_institute_id uuid,
  p_request_key text,
  p_expected_version bigint,
  p_generation_mode text,
  p_billing_cycle text,
  p_first_month_mode text,
  p_free_last_n_days integer,
  p_due_day integer,
  p_advance_discount_min_months integer default 0,
  p_advance_discount_bps integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_cur public.institute_billing_settings;
  v_row public.institute_billing_settings;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'ver', p_expected_version, 'mode', p_generation_mode, 'cycle', p_billing_cycle,
    'first', p_first_month_mode, 'free_n', p_free_last_n_days, 'due_day', p_due_day,
    'adv_m', p_advance_discount_min_months, 'adv_bps', p_advance_discount_bps
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'upsert_billing_settings', v_hash);
  if v_cached is not null then return v_cached; end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  select * into v_cur from public.institute_billing_settings where institute_id = p_institute_id for update;
  if found then
    if p_expected_version is null or v_cur.version <> p_expected_version then
      raise exception 'Stale billing settings update' using errcode = '40001';
    end if;
    update public.institute_billing_settings set
      generation_mode = p_generation_mode,
      billing_cycle = p_billing_cycle,
      first_month_mode = p_first_month_mode,
      free_last_n_days = p_free_last_n_days,
      due_day = p_due_day,
      advance_discount_min_months = coalesce(p_advance_discount_min_months, 0),
      advance_discount_bps = coalesce(p_advance_discount_bps, 0),
      version = version + 1,
      updated_by = auth.uid(),
      updated_at = clock_timestamp()
    where institute_id = p_institute_id
    returning * into v_row;
  else
    if p_expected_version is not null and p_expected_version <> 0 then
      raise exception 'Stale billing settings update' using errcode = '40001';
    end if;
    insert into public.institute_billing_settings (
      institute_id, generation_mode, billing_cycle, first_month_mode, free_last_n_days,
      due_day, advance_discount_min_months, advance_discount_bps, updated_by
    ) values (
      p_institute_id, p_generation_mode, p_billing_cycle, p_first_month_mode, p_free_last_n_days,
      p_due_day, coalesce(p_advance_discount_min_months, 0), coalesce(p_advance_discount_bps, 0), auth.uid()
    ) returning * into v_row;
  end if;

  perform fee_private.log_financial_audit(p_institute_id, 'institute_billing_settings', p_institute_id, 'UPSERT',
    jsonb_build_object('version', v_row.version, 'generation_mode', v_row.generation_mode, 'billing_cycle', v_row.billing_cycle));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'upsert_billing_settings', v_hash,
    jsonb_build_object('settings', to_jsonb(v_row)));
end $$;

create function public.set_late_fee_policy(
  p_institute_id uuid,
  p_request_key text,
  p_enabled boolean,
  p_due_day integer,
  p_grace_days integer,
  p_mode text,
  p_amount_paise bigint,
  p_max_cap_paise bigint,
  p_apply_on_partial_balance boolean,
  p_effective_from date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_next_ver integer;
  v_row public.late_fee_policies;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'enabled', p_enabled, 'due_day', p_due_day, 'grace', p_grace_days, 'mode', p_mode,
    'amount', p_amount_paise, 'cap', p_max_cap_paise, 'partial', p_apply_on_partial_balance,
    'effective_from', p_effective_from
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'set_late_fee_policy', v_hash);
  if v_cached is not null then return v_cached; end if;

  select coalesce(max(policy_version), 0) + 1 into v_next_ver
  from public.late_fee_policies where institute_id = p_institute_id;

  insert into public.late_fee_policies (
    institute_id, policy_version, enabled, due_day, grace_days, mode,
    amount_paise, max_cap_paise, apply_on_partial_balance, effective_from, created_by
  ) values (
    p_institute_id, v_next_ver, coalesce(p_enabled, false), p_due_day, p_grace_days, p_mode,
    coalesce(p_amount_paise, 0), coalesce(p_max_cap_paise, 0), coalesce(p_apply_on_partial_balance, true),
    p_effective_from, auth.uid()
  ) returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'late_fee_policies', v_row.id, 'INSERT',
    jsonb_build_object('policy_version', v_row.policy_version, 'enabled', v_row.enabled, 'mode', v_row.mode, 'amount_paise', v_row.amount_paise));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'set_late_fee_policy', v_hash,
    jsonb_build_object('policy', to_jsonb(v_row)));
end $$;

create function public.upsert_fee_rule(
  p_institute_id uuid,
  p_request_key text,
  p_category_code text,
  p_scope text,
  p_target_id uuid,
  p_amount_paise bigint,
  p_effective_from date,
  p_note text default null,
  p_retire_rule_id uuid default null,
  p_expected_version bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := lower(btrim(coalesce(p_category_code, '')));
  v_hash text;
  v_cached jsonb;
  v_row public.fee_rules;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'cat', v_code, 'scope', p_scope, 'target', p_target_id, 'amt', p_amount_paise,
    'eff', p_effective_from, 'note', nullif(btrim(p_note), ''),
    'retire', p_retire_rule_id, 'ver', p_expected_version
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'upsert_fee_rule', v_hash);
  if v_cached is not null then return v_cached; end if;

  if p_retire_rule_id is not null then
    select * into v_row from public.fee_rules
      where institute_id = p_institute_id and id = p_retire_rule_id for update;
    if not found then
      raise exception 'Fee rule not found' using errcode = 'P0002';
    end if;
    if p_expected_version is null or v_row.version <> p_expected_version then
      raise exception 'Stale fee rule update' using errcode = '40001';
    end if;
    update public.fee_rules set
      status = 'retired',
      retired_on = greatest(v_row.effective_from, coalesce(p_effective_from, (statement_timestamp() at time zone 'Asia/Kolkata')::date)),
      version = version + 1,
      updated_at = clock_timestamp()
    where institute_id = p_institute_id and id = p_retire_rule_id
    returning * into v_row;

    perform fee_private.log_financial_audit(p_institute_id, 'fee_rules', v_row.id, 'RETIRE',
      jsonb_build_object('category', v_row.category_code, 'scope', v_row.scope, 'retired_on', v_row.retired_on));
    return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'upsert_fee_rule', v_hash,
      jsonb_build_object('rule', to_jsonb(v_row)));
  end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  insert into public.fee_rules (
    institute_id, category_code, scope,
    class_id, batch_id, student_id,
    amount_paise, effective_from, note, created_by
  ) values (
    p_institute_id, v_code, p_scope,
    case when p_scope = 'class' then p_target_id else null end,
    case when p_scope = 'batch' then p_target_id else null end,
    case when p_scope = 'student' then p_target_id else null end,
    p_amount_paise, p_effective_from, nullif(btrim(p_note), ''), auth.uid()
  ) returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'fee_rules', v_row.id, 'INSERT',
    jsonb_build_object('category', v_row.category_code, 'scope', v_row.scope, 'amount_paise', v_row.amount_paise, 'effective_from', v_row.effective_from));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'upsert_fee_rule', v_hash,
    jsonb_build_object('rule', to_jsonb(v_row)));
end $$;

create function public.create_student_concession(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_category_code text,
  p_kind text,
  p_value bigint,
  p_label text,
  p_reason text,
  p_effective_from date,
  p_expires_on date default null,
  p_source text default 'manual',
  p_approve boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cat text := nullif(lower(btrim(coalesce(p_category_code, ''))), '');
  v_status text;
  v_hash text;
  v_cached jsonb;
  v_row public.student_concessions;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  -- Sibling suggestions never silently activate without explicit approval.
  v_status := case
    when p_source = 'sibling_suggestion' and not coalesce(p_approve, false) then 'pending_approval'
    when coalesce(p_approve, true) then 'active'
    else 'pending_approval'
  end;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'student', p_student_id, 'cat', v_cat, 'kind', p_kind, 'val', p_value,
    'label', btrim(p_label), 'reason', btrim(coalesce(p_reason, '')),
    'eff', p_effective_from, 'exp', p_expires_on,
    'src', p_source, 'status', v_status
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'create_student_concession', v_hash);
  if v_cached is not null then return v_cached; end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  insert into public.student_concessions (
    institute_id, student_id, category_code, kind, value, label, reason,
    effective_from, expires_on, source, status, approved_by, approved_at, created_by
  ) values (
    p_institute_id, p_student_id, v_cat, p_kind,
    case when p_kind = 'full_scholarship' then 0 else p_value end,
    btrim(p_label), btrim(p_reason), p_effective_from, p_expires_on, p_source, v_status,
    case when v_status = 'active' then auth.uid() else null end,
    case when v_status = 'active' then clock_timestamp() else null end,
    auth.uid()
  ) returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'student_concessions', v_row.id, 'INSERT',
    jsonb_build_object('student_id', v_row.student_id, 'kind', v_row.kind, 'value', v_row.value, 'status', v_row.status, 'source', v_row.source));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'create_student_concession', v_hash,
    jsonb_build_object('concession_id', v_row.id, 'status', v_row.status, 'version', v_row.version));
end $$;

create function public.set_student_concession_status(
  p_institute_id uuid,
  p_request_key text,
  p_concession_id uuid,
  p_expected_version bigint,
  p_status text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_row public.student_concessions;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'id', p_concession_id, 'ver', p_expected_version, 'status', p_status
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'set_student_concession_status', v_hash);
  if v_cached is not null then return v_cached; end if;

  if p_status is null or p_status not in ('active', 'rejected', 'expired') then
    raise exception 'Invalid concession status' using errcode = '22023';
  end if;
  select * into v_row from public.student_concessions
    where institute_id = p_institute_id and id = p_concession_id for update;
  if not found then
    raise exception 'Concession not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or v_row.version <> p_expected_version then
    raise exception 'Stale concession update' using errcode = '40001';
  end if;

  update public.student_concessions set
    status = p_status,
    approved_by = case when p_status = 'active' then auth.uid() else approved_by end,
    approved_at = case when p_status = 'active' then clock_timestamp() else approved_at end,
    version = version + 1,
    updated_at = clock_timestamp()
  where institute_id = p_institute_id and id = p_concession_id
  returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'student_concessions', v_row.id, 'STATUS',
    jsonb_build_object('student_id', v_row.student_id, 'status', v_row.status, 'version', v_row.version));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'set_student_concession_status', v_hash,
    jsonb_build_object('concession_id', v_row.id, 'status', v_row.status, 'version', v_row.version));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Registration & one-time charge RPC (Admin-only, idempotent)
-- ---------------------------------------------------------------------------
create function public.create_one_time_charge(
  p_institute_id uuid,
  p_request_key text,
  p_student_id uuid,
  p_category_code text,
  p_charge_kind text,
  p_period_month text,
  p_description text,
  p_amount_paise bigint,
  p_due_date date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := lower(btrim(coalesce(p_category_code, '')));
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_hash text;
  v_cached jsonb;
  v_stu record;
  v_policy public.late_fee_policies;
  v_due date;
  v_con record;
  v_disc bigint := 0;
  v_row public.fee_charges;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  if p_charge_kind is null or p_charge_kind not in ('registration', 'one_time') then
    raise exception 'Charge kind must be registration or one_time' using errcode = '22023';
  end if;
  if not fee_private.valid_period_month(p_period_month) then
    raise exception 'Invalid period month' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'student', p_student_id, 'cat', v_code, 'kind', p_charge_kind, 'period', p_period_month,
    'desc', btrim(p_description), 'amt', p_amount_paise, 'due', p_due_date
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'create_one_time_charge', v_hash);
  if v_cached is not null then return v_cached; end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  select s.id, s.admitted_on, s.active, s.batch_id, b.session_id, b.class_id
  into v_stu
  from public.students s
  join public.batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  where s.institute_id = p_institute_id and s.id = p_student_id;
  if not found then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  if not v_stu.active then
    raise exception 'Cannot create new charge for inactive student' using errcode = '23514';
  end if;
  if fee_private.month_end(p_period_month) < v_stu.admitted_on then
    raise exception 'Cannot bill before student admission date' using errcode = '23514';
  end if;

  v_due := coalesce(p_due_date, greatest(v_stu.admitted_on, fee_private.billing_due_date(p_period_month, 10)));
  v_policy := fee_private.current_late_fee_policy(p_institute_id, v_due);

  select c.id, c.kind, c.value into v_con
  from public.student_concessions c
  where c.institute_id = p_institute_id
    and c.student_id = p_student_id
    and c.status = 'active'
    and (c.category_code is null or c.category_code = v_code)
    and c.effective_from <= v_due
    and coalesce(c.expires_on, date '9999-12-31') >= v_due
  order by (c.category_code is not null) desc, c.effective_from desc, c.created_at desc
  limit 1;
  if found then
    v_disc := fee_private.calc_concession_paise(p_amount_paise, v_con.kind, v_con.value);
  end if;

  insert into public.fee_charges (
    institute_id, student_id, session_id, class_id, batch_id, category_code,
    charge_kind, period_month, description, due_date, original_paise,
    concession_id, discount_paise, fee_source, billing_snapshot,
    late_fee_policy_id, late_fee_policy_snapshot, is_future, created_by
  ) values (
    p_institute_id, p_student_id, v_stu.session_id, v_stu.class_id, v_stu.batch_id, v_code,
    p_charge_kind, p_period_month, btrim(p_description), v_due, p_amount_paise,
    case when v_disc > 0 then v_con.id else null end, v_disc,
    case when p_amount_paise = 0 then 'explicit_zero' else 'explicit_one_time' end,
    jsonb_build_object('charge_kind', p_charge_kind, 'due_date', v_due),
    v_policy.id,
    case when v_policy.id is not null then to_jsonb(v_policy) else null end,
    fee_private.month_start(p_period_month) > date_trunc('month', v_today)::date,
    auth.uid()
  ) returning * into v_row;

  perform fee_private.log_financial_audit(p_institute_id, 'fee_charges', v_row.id, 'INSERT',
    jsonb_build_object('student_id', v_row.student_id, 'category', v_row.category_code, 'charge_kind', v_row.charge_kind, 'original_paise', v_row.original_paise, 'discount_paise', v_row.discount_paise));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'create_one_time_charge', v_hash,
    jsonb_build_object('charge_id', v_row.id, 'original_paise', v_row.original_paise, 'discount_paise', v_row.discount_paise));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Set-based Monthly Tuition Preview & Execute RPCs (Admin-only)
-- ---------------------------------------------------------------------------
create function public.preview_monthly_fee_generation(
  p_institute_id uuid,
  p_period_month text,
  p_scope_type text default 'institute',
  p_scope_id uuid default null,
  p_after_student_id uuid default null,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_hash text;
  v_summary jsonb;
  v_items jsonb;
begin
  if auth.uid() is null or not fee_private.member(p_institute_id, true) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if not fee_private.valid_period_month(p_period_month) then
    raise exception 'Invalid period month' using errcode = '22023';
  end if;
  if p_scope_type is null
     or p_scope_type not in ('institute', 'session', 'class', 'batch', 'student')
     or (p_scope_type = 'institute') <> (p_scope_id is null) then
    raise exception 'Invalid generation scope' using errcode = '22023';
  end if;

  with plan as (
    select * from fee_private.compute_monthly_tuition_plan(p_institute_id, p_period_month, p_scope_type, p_scope_id)
  ),
  cfg as (
    select
      coalesce(bs.version, 0) as settings_version,
      coalesce(bs.generation_mode, 'manual') as generation_mode,
      coalesce(bs.billing_cycle, 'calendar_month') as billing_cycle,
      coalesce(bs.first_month_mode, 'pro_rata') as first_month_mode,
      coalesce(bs.free_last_n_days, 0) as free_last_n_days,
      coalesce(bs.due_day, 10) as due_day
    from (select 1) _
    left join public.institute_billing_settings bs on bs.institute_id = p_institute_id
  )
  select
    fee_private.financial_payload_hash(jsonb_build_object(
      'period', p_period_month,
      'scope_type', p_scope_type,
      'scope_id', p_scope_id,
      'settings', (select to_jsonb(cfg) from cfg),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_array(
          p.student_id, p.batch_id, p.status, p.skip_reason, p.due_date,
          p.original_paise, p.concession_id, p.discount_paise, p.waiver_paise,
          p.fee_rule_id, p.fee_source, p.applied_rule
        ) order by p.student_id)
        from plan p
      ), '[]'::jsonb)
    )),
    jsonb_build_object(
      'eligible_count', count(*) filter (where p.status in ('generate', 'existing')),
      'existing_count', count(*) filter (where p.status = 'existing'),
      'new_count', count(*) filter (where p.status = 'generate'),
      'skipped_count', count(*) filter (where p.status = 'skipped'),
      'missing_config_count', count(*) filter (where p.status = 'missing_config'),
      'new_gross_paise', coalesce(sum(p.original_paise) filter (where p.status = 'generate'), 0),
      'new_discount_paise', coalesce(sum(p.discount_paise) filter (where p.status = 'generate'), 0),
      'new_waiver_paise', coalesce(sum(p.waiver_paise) filter (where p.status = 'generate'), 0),
      'new_net_paise', coalesce(sum(p.net_paise) filter (where p.status = 'generate'), 0)
    ),
    coalesce((
      select jsonb_agg(to_jsonb(page_rows) order by page_rows.student_id)
      from (
        select p.*
        from plan p
        where p_after_student_id is null or p.student_id > p_after_student_id
        order by p.student_id asc
        limit v_lim
      ) page_rows
    ), '[]'::jsonb)
  into v_hash, v_summary, v_items
  from plan p;

  return jsonb_build_object(
    'period_month', p_period_month,
    'scope_type', p_scope_type,
    'scope_id', p_scope_id,
    'preview_hash', v_hash,
    'summary', v_summary,
    'items', v_items
  );
end $$;

-- Shared internal execution core (caller MUST already hold institute_subscriptions FOR UPDATE lock
-- and have verified authorization for either manual Admin execution or authorized automatic backend execution).
create function fee_private.execute_monthly_fee_generation_core(
  p_institute_id uuid,
  p_request_key text,
  p_period_month text,
  p_scope_type text,
  p_scope_id uuid,
  p_expected_preview_hash text,
  p_mode text,
  p_confirm boolean,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_settings public.institute_billing_settings;
  v_settings_json jsonb;
  v_req_hash text;
  v_cached jsonb;
  v_actual_hash text;
  v_run_id uuid;
  v_policy public.late_fee_policies;
  v_elig integer := 0;
  v_exist integer := 0;
  v_gen integer := 0;
  v_skip integer := 0;
  v_miss integer := 0;
  v_gross bigint := 0;
  v_disc bigint := 0;
  v_waiv bigint := 0;
  v_net bigint := 0;
begin
  if p_mode is null or p_mode not in ('manual', 'automatic') then
    raise exception 'Invalid generation mode' using errcode = '22023';
  end if;
  if p_mode = 'manual' and p_confirm is distinct from true then
    raise exception 'Explicit confirmation is required for manual fee generation' using errcode = '22023';
  end if;
  if not fee_private.valid_period_month(p_period_month) then
    raise exception 'Invalid period month' using errcode = '22023';
  end if;
  if p_scope_type is null
     or p_scope_type not in ('institute', 'session', 'class', 'batch', 'student')
     or (p_scope_type = 'institute') <> (p_scope_id is null) then
    raise exception 'Invalid generation scope' using errcode = '22023';
  end if;

  -- Lock and revalidate persisted billing settings under the tenant lock.
  select * into v_settings
  from public.institute_billing_settings
  where institute_id = p_institute_id
  for share;

  if p_mode = 'automatic' and (not found or v_settings.generation_mode is distinct from 'automatic') then
    raise exception 'Automatic fee generation is not enabled for this institute' using errcode = '23514';
  end if;

  v_settings_json := jsonb_build_object(
    'settings_version', coalesce(v_settings.version, 0),
    'generation_mode', coalesce(v_settings.generation_mode, 'manual'),
    'billing_cycle', coalesce(v_settings.billing_cycle, 'calendar_month'),
    'first_month_mode', coalesce(v_settings.first_month_mode, 'pro_rata'),
    'free_last_n_days', coalesce(v_settings.free_last_n_days, 0),
    'due_day', coalesce(v_settings.due_day, 10)
  );

  v_req_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'period', p_period_month, 'scope_type', p_scope_type, 'scope_id', p_scope_id,
    'expected_hash', p_expected_preview_hash, 'mode', p_mode, 'confirm', p_confirm
  ));
  -- Actor-scoped idempotency (uses explicit p_actor_id so trusted automatic runner
  -- also enforces consistent key conflict checks).
  if p_actor_id is not null then
    v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'execute_monthly_fee_generation', v_req_hash);
    if v_cached is not null then return v_cached; end if;
  else
    declare
      v_key text := btrim(coalesce(p_request_key, ''));
      v_existing fee_private.financial_idempotency_requests;
    begin
      if v_key ~ '[[:space:]]' or length(v_key) < 8 or length(v_key) > 128 then
        raise exception 'Request key must be between 8 and 128 characters' using errcode = '22023';
      end if;
      select * into v_existing from fee_private.financial_idempotency_requests
      where institute_id = p_institute_id and request_key = v_key;
      if found then
        if v_existing.actor_id <> '00000000-0000-0000-0000-000000000000'::uuid
           or v_existing.operation <> 'execute_monthly_fee_generation'
           or v_existing.payload_hash <> v_req_hash then
          raise exception 'Idempotency key reused with conflicting payload' using errcode = '22023';
        end if;
        return jsonb_build_object('replayed', true) || v_existing.response_summary;
      end if;
    end;
  end if;

  perform fee_private.ensure_default_fee_categories(p_institute_id);

  -- Recompute full preview hash inside the tenant write lock to detect stale previews
  -- (including billing settings, effective batches, fee rules, and concessions).
  select
    fee_private.financial_payload_hash(jsonb_build_object(
      'period', p_period_month,
      'scope_type', p_scope_type,
      'scope_id', p_scope_id,
      'settings', v_settings_json,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_array(
          p.student_id, p.batch_id, p.status, p.skip_reason, p.due_date,
          p.original_paise, p.concession_id, p.discount_paise, p.waiver_paise,
          p.fee_rule_id, p.fee_source, p.applied_rule
        ) order by p.student_id)
        from fee_private.compute_monthly_tuition_plan(p_institute_id, p_period_month, p_scope_type, p_scope_id) p
      ), '[]'::jsonb)
    )),
    count(*) filter (where p.status in ('generate', 'existing')),
    count(*) filter (where p.status = 'existing'),
    count(*) filter (where p.status = 'skipped'),
    count(*) filter (where p.status = 'missing_config'),
    coalesce(sum(p.original_paise) filter (where p.status = 'generate'), 0),
    coalesce(sum(p.discount_paise) filter (where p.status = 'generate'), 0),
    coalesce(sum(p.waiver_paise) filter (where p.status = 'generate'), 0),
    coalesce(sum(p.net_paise) filter (where p.status = 'generate'), 0)
  into v_actual_hash, v_elig, v_exist, v_skip, v_miss, v_gross, v_disc, v_waiv, v_net
  from fee_private.compute_monthly_tuition_plan(p_institute_id, p_period_month, p_scope_type, p_scope_id) p;

  if p_expected_preview_hash is null or v_actual_hash <> p_expected_preview_hash then
    raise exception 'Stale fee generation preview; refresh preview and confirm again' using errcode = '40001';
  end if;

  insert into public.fee_generation_runs (
    institute_id, period_month, mode, scope_type, scope_id, status, preview_hash,
    eligible_count, existing_count, skipped_count, missing_config_count,
    gross_paise, discount_paise, waiver_paise, net_paise, started_by
  ) values (
    p_institute_id, p_period_month, p_mode, p_scope_type, p_scope_id, 'running', v_actual_hash,
    v_elig, v_exist, v_skip, v_miss, v_gross, v_disc, v_waiv, v_net, p_actor_id
  ) returning id into v_run_id;

  v_policy := fee_private.current_late_fee_policy(p_institute_id, fee_private.month_start(p_period_month));

  -- Set-based insert (zero N+1), protected by unique index + ON CONFLICT DO NOTHING.
  with inserted as (
    insert into public.fee_charges (
      institute_id, student_id, session_id, class_id, batch_id, category_code,
      charge_kind, period_month, description, due_date, original_paise,
      concession_id, discount_paise, fee_rule_id, fee_source, generation_run_id,
      billing_snapshot, late_fee_policy_id, late_fee_policy_snapshot, is_future, created_by
    )
    select
      p_institute_id, p.student_id, p.session_id, p.class_id, p.batch_id, 'tuition',
      'recurring_tuition', p_period_month,
      format('Monthly Tuition — %s', p_period_month),
      p.due_date, p.original_paise,
      p.concession_id, p.discount_paise, p.fee_rule_id, p.fee_source, v_run_id,
      jsonb_build_object(
        'applied_rule', p.applied_rule,
        'history_source', p.history_source,
        'period_month', p_period_month
      ),
      v_policy.id,
      case when v_policy.id is not null then to_jsonb(v_policy) else null end,
      fee_private.month_start(p_period_month) > date_trunc('month', v_today)::date,
      p_actor_id
    from fee_private.compute_monthly_tuition_plan(p_institute_id, p_period_month, p_scope_type, p_scope_id) p
    where p.status = 'generate'
    on conflict (institute_id, student_id, category_code, period_month)
      where charge_kind = 'recurring_tuition' do nothing
    returning 1
  )
  select count(*) into v_gen from inserted;

  update public.fee_generation_runs set
    status = 'completed',
    generated_count = v_gen,
    completed_at = clock_timestamp()
  where institute_id = p_institute_id and id = v_run_id;

  perform fee_private.log_financial_audit(p_institute_id, 'fee_generation_runs', v_run_id, 'GENERATE',
    jsonb_build_object(
      'period_month', p_period_month, 'mode', p_mode, 'scope_type', p_scope_type,
      'generated_count', v_gen, 'skipped_count', v_skip, 'missing_config_count', v_miss, 'net_paise', v_net
    ));

  declare
    v_summary jsonb := jsonb_build_object(
      'run_id', v_run_id,
      'period_month', p_period_month,
      'mode', p_mode,
      'eligible_count', v_elig,
      'existing_count', v_exist,
      'generated_count', v_gen,
      'skipped_count', v_skip,
      'missing_config_count', v_miss,
      'gross_paise', v_gross,
      'discount_paise', v_disc,
      'waiver_paise', v_waiv,
      'net_paise', v_net
    );
  begin
    if p_actor_id is not null then
      return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'execute_monthly_fee_generation', v_req_hash, v_summary);
    end if;
    insert into fee_private.financial_idempotency_requests (
      institute_id, request_key, operation, payload_hash, actor_id, response_summary
    ) values (
      p_institute_id, btrim(p_request_key), 'execute_monthly_fee_generation', v_req_hash,
      '00000000-0000-0000-0000-000000000000'::uuid, v_summary
    );
    return jsonb_build_object('replayed', false) || v_summary;
  end;
end $$;

-- Strictly internal automatic execution entrypoint (NOT granted to anon, authenticated, or service_role).
-- Future scheduled workers must call through a separately reviewed trusted backend boundary.
create function fee_private.execute_automatic_fee_generation(
  p_institute_id uuid,
  p_request_key text,
  p_period_month text,
  p_scope_type text default 'institute',
  p_scope_id uuid default null,
  p_expected_preview_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_term public.institute_subscriptions;
begin
  select * into v_term from public.institute_subscriptions
  where institute_id = p_institute_id for update;
  if not found or v_term.status <> 'active'
     or v_term.starts_at > statement_timestamp()
     or (v_term.expires_at is not null and v_term.expires_at <= clock_timestamp()) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  return fee_private.execute_monthly_fee_generation_core(
    p_institute_id, p_request_key, p_period_month, p_scope_type, p_scope_id,
    p_expected_preview_hash, 'automatic', false, auth.uid()
  );
end $$;

revoke all on function fee_private.execute_monthly_fee_generation_core(uuid, text, text, text, uuid, text, text, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function fee_private.execute_automatic_fee_generation(uuid, text, text, text, uuid, text) from public, anon, authenticated, service_role;

-- Authenticated Admin entrypoint: MANUAL mode ONLY. Cannot bypass confirmation via p_mode='automatic'.
create function public.execute_monthly_fee_generation(
  p_institute_id uuid,
  p_request_key text,
  p_period_month text,
  p_scope_type text,
  p_scope_id uuid,
  p_expected_preview_hash text,
  p_mode text default 'manual',
  p_confirm boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  if p_mode is null or p_mode not in ('manual', 'automatic') then
    raise exception 'Invalid generation mode' using errcode = '22023';
  end if;
  if p_mode = 'automatic' then
    raise exception 'Automatic fee generation requires an authorized backend execution path' using errcode = '42501';
  end if;
  return fee_private.execute_monthly_fee_generation_core(
    p_institute_id, p_request_key, p_period_month, p_scope_type, p_scope_id,
    p_expected_preview_hash, 'manual', p_confirm, auth.uid()
  );
end $$;

-- ---------------------------------------------------------------------------
-- 9. Waivers RPCs (Admin-only, append-only, mandatory reasons, idempotent)
-- ---------------------------------------------------------------------------
create function public.grant_fee_waiver(
  p_institute_id uuid,
  p_request_key text,
  p_charge_id uuid,
  p_kind text,
  p_amount_paise bigint,
  p_reason_code text,
  p_internal_reason_note text,
  p_parent_label text default 'Approved waiver'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text;
  v_cached jsonb;
  v_charge public.fee_charges;
  v_max_waivable bigint;
  v_waive bigint;
  v_waiver public.fee_waivers;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  if p_kind is null or p_kind not in ('full', 'partial') then
    raise exception 'Invalid waiver kind' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_internal_reason_note, '')), '') is null then
    raise exception 'Internal waiver reason is required' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'charge', p_charge_id, 'kind', p_kind, 'amt', p_amount_paise,
    'code', p_reason_code, 'note', btrim(coalesce(p_internal_reason_note, '')),
    'label', btrim(coalesce(p_parent_label, 'Approved waiver'))
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'grant_fee_waiver', v_hash);
  if v_cached is not null then return v_cached; end if;

  select * into v_charge from public.fee_charges
    where institute_id = p_institute_id and id = p_charge_id for update;
  if not found then
    raise exception 'Fee charge not found' using errcode = 'P0002';
  end if;

  -- Never waive already-paid amounts or exceed original - discount - prior waivers.
  v_max_waivable := v_charge.original_paise - v_charge.discount_paise - v_charge.waiver_paise - v_charge.paid_principal_paise;
  if v_max_waivable <= 0 then
    raise exception 'No unpaid principal remains to waive' using errcode = '23514';
  end if;
  v_waive := case when p_kind = 'full' then v_max_waivable else p_amount_paise end;
  if v_waive is null or v_waive <= 0 or v_waive > v_max_waivable then
    raise exception 'Waiver amount exceeds unpaid principal (% paise)', v_max_waivable using errcode = '23514';
  end if;

  insert into public.fee_waivers (
    institute_id, charge_id, student_id, period_month, kind, amount_paise,
    reason_code, internal_reason_note, parent_label, approved_by
  ) values (
    p_institute_id, v_charge.id, v_charge.student_id, v_charge.period_month, p_kind, v_waive,
    p_reason_code, btrim(p_internal_reason_note), btrim(coalesce(nullif(p_parent_label, ''), 'Approved waiver')), auth.uid()
  ) returning * into v_waiver;

  update public.fee_charges set
    waiver_paise = waiver_paise + v_waive
  where institute_id = p_institute_id and id = v_charge.id;

  -- Note: never store internal medical/financial hardship text in audit logs.
  perform fee_private.log_financial_audit(p_institute_id, 'fee_waivers', v_waiver.id, 'INSERT',
    jsonb_build_object('charge_id', v_charge.id, 'student_id', v_charge.student_id, 'kind', p_kind, 'amount_paise', v_waive, 'reason_code', p_reason_code));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'grant_fee_waiver', v_hash,
    jsonb_build_object('waiver_id', v_waiver.id, 'charge_id', v_charge.id, 'amount_paise', v_waive));
end $$;

create function public.grant_late_fee_waiver(
  p_institute_id uuid,
  p_request_key text,
  p_charge_id uuid,
  p_amount_paise bigint,
  p_internal_reason_note text,
  p_parent_label text default 'Late fee waiver'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  v_hash text;
  v_cached jsonb;
  v_charge public.fee_charges;
  v_snap jsonb;
  v_assessed bigint;
  v_max_waivable bigint;
  v_waiver public.late_fee_waivers;
begin
  perform fee_private.lock_tenant_write(p_institute_id, true);
  if nullif(btrim(coalesce(p_internal_reason_note, '')), '') is null then
    raise exception 'Internal waiver reason is required' using errcode = '22023';
  end if;
  v_hash := fee_private.financial_payload_hash(jsonb_build_object(
    'charge', p_charge_id, 'amt', p_amount_paise,
    'note', btrim(coalesce(p_internal_reason_note, '')),
    'label', btrim(coalesce(p_parent_label, 'Late fee waiver'))
  ));
  v_cached := fee_private.check_financial_idempotency(p_institute_id, p_request_key, 'grant_late_fee_waiver', v_hash);
  if v_cached is not null then return v_cached; end if;

  select * into v_charge from public.fee_charges
    where institute_id = p_institute_id and id = p_charge_id for update;
  if not found then
    raise exception 'Fee charge not found' using errcode = 'P0002';
  end if;

  -- Freeze assessed late fee from the charge's stored policy snapshot on first waiver/payment.
  if v_charge.assessed_late_paise is not null then
    v_assessed := v_charge.assessed_late_paise;
  else
    v_snap := v_charge.late_fee_policy_snapshot;
    v_assessed := fee_private.calc_late_fee_paise(
      v_charge.original_paise, v_charge.discount_paise, v_charge.waiver_paise,
      v_charge.paid_principal_paise, v_charge.due_date, v_today,
      coalesce((v_snap->>'enabled')::boolean, false),
      coalesce((v_snap->>'grace_days')::integer, 0),
      coalesce(v_snap->>'mode', 'fixed'),
      coalesce((v_snap->>'amount_paise')::bigint, 0),
      coalesce((v_snap->>'max_cap_paise')::bigint, 0),
      coalesce((v_snap->>'apply_on_partial_balance')::boolean, true)
    );
  end if;

  v_max_waivable := v_assessed - v_charge.paid_late_paise - v_charge.late_fee_waived_paise;
  if v_assessed <= 0 or v_max_waivable <= 0 then
    raise exception 'No unpaid late fee remains to waive' using errcode = '23514';
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > v_max_waivable then
    raise exception 'Late fee waiver exceeds unpaid late fee (% paise)', v_max_waivable using errcode = '23514';
  end if;

  insert into public.late_fee_waivers (
    institute_id, charge_id, student_id, assessed_late_paise, amount_paise,
    internal_reason_note, parent_label, approved_by
  ) values (
    p_institute_id, v_charge.id, v_charge.student_id, v_assessed, p_amount_paise,
    btrim(p_internal_reason_note), btrim(coalesce(nullif(p_parent_label, ''), 'Late fee waiver')), auth.uid()
  ) returning * into v_waiver;

  update public.fee_charges set
    assessed_late_paise = coalesce(assessed_late_paise, v_assessed),
    late_fee_assessed_at = coalesce(late_fee_assessed_at, clock_timestamp()),
    late_fee_waived_paise = late_fee_waived_paise + p_amount_paise
  where institute_id = p_institute_id and id = v_charge.id;

  perform fee_private.log_financial_audit(p_institute_id, 'late_fee_waivers', v_waiver.id, 'INSERT',
    jsonb_build_object('charge_id', v_charge.id, 'student_id', v_charge.student_id, 'assessed_late_paise', v_assessed, 'amount_paise', p_amount_paise));
  return fee_private.record_financial_idempotency(p_institute_id, p_request_key, 'grant_late_fee_waiver', v_hash,
    jsonb_build_object('late_fee_waiver_id', v_waiver.id, 'charge_id', v_charge.id, 'assessed_late_paise', v_assessed, 'amount_paise', p_amount_paise));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Read RPCs (both Admin & Accountant; expired terms preserve reads)
-- ---------------------------------------------------------------------------
create function public.get_fee_configuration(p_institute_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select case when fee_private.member(p_institute_id) then jsonb_build_object(
    'categories', coalesce((select jsonb_agg(to_jsonb(c) order by c.is_custom, c.code) from public.fee_categories c where c.institute_id = p_institute_id), '[]'::jsonb),
    'billing_settings', (select to_jsonb(bs) from public.institute_billing_settings bs where bs.institute_id = p_institute_id),
    'late_fee_policy', (select to_jsonb(lp) from public.late_fee_policies lp where lp.institute_id = p_institute_id order by lp.effective_from desc, lp.policy_version desc limit 1),
    'active_rules', coalesce((select jsonb_agg(to_jsonb(r) order by r.category_code, r.scope, r.effective_from desc) from public.fee_rules r where r.institute_id = p_institute_id and r.status = 'active'), '[]'::jsonb)
  ) else null end;
$$;

create function public.get_fee_charge_late_preview(
  p_institute_id uuid,
  p_charge_id uuid,
  p_as_of_date date default null
) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'charge_id', c.id,
    'is_frozen', c.assessed_late_paise is not null,
    'assessed_late_paise', coalesce(
      c.assessed_late_paise,
      fee_private.calc_late_fee_paise(
        c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
        c.due_date, coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date),
        coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
        coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
        coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
        coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
        coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
        coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
      )
    ),
    'waived_late_paise', c.late_fee_waived_paise,
    'paid_late_paise', c.paid_late_paise
  )
  from public.fee_charges c
  where c.institute_id = p_institute_id
    and c.id = p_charge_id
    and fee_private.member(p_institute_id);
$$;

create function public.get_student_fee_charges(
  p_institute_id uuid,
  p_student_id uuid,
  p_as_of_date date default null
) returns table (
  id uuid,
  period_month text,
  category_code text,
  charge_kind text,
  description text,
  due_date date,
  batch_id uuid,
  class_id uuid,
  session_id uuid,
  original_paise bigint,
  discount_paise bigint,
  waiver_paise bigint,
  net_principal_paise bigint,
  paid_principal_paise bigint,
  principal_balance_paise bigint,
  late_fee_paise bigint,
  late_fee_is_frozen boolean,
  late_fee_waived_paise bigint,
  paid_late_paise bigint,
  late_fee_balance_paise bigint,
  total_balance_paise bigint,
  is_future boolean,
  fee_source text
)
language sql stable security invoker set search_path = '' as $$
  with calc as (
    select
      c.*,
      greatest(0::bigint, c.original_paise - c.discount_paise - c.waiver_paise) as net_p,
      coalesce(
        c.assessed_late_paise,
        fee_private.calc_late_fee_paise(
          c.original_paise, c.discount_paise, c.waiver_paise, c.paid_principal_paise,
          c.due_date, coalesce(p_as_of_date, (statement_timestamp() at time zone 'Asia/Kolkata')::date),
          coalesce((c.late_fee_policy_snapshot->>'enabled')::boolean, false),
          coalesce((c.late_fee_policy_snapshot->>'grace_days')::integer, 0),
          coalesce(c.late_fee_policy_snapshot->>'mode', 'fixed'),
          coalesce((c.late_fee_policy_snapshot->>'amount_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'max_cap_paise')::bigint, 0),
          coalesce((c.late_fee_policy_snapshot->>'apply_on_partial_balance')::boolean, true)
        )
      ) as lf
    from public.fee_charges c
    where c.institute_id = p_institute_id
      and c.student_id = p_student_id
      and fee_private.member(p_institute_id)
  )
  select
    id, period_month, category_code, charge_kind, description, due_date,
    batch_id, class_id, session_id,
    original_paise, discount_paise, waiver_paise,
    net_p, paid_principal_paise, greatest(0::bigint, net_p - paid_principal_paise),
    lf, assessed_late_paise is not null, late_fee_waived_paise, paid_late_paise,
    greatest(0::bigint, lf - late_fee_waived_paise - paid_late_paise),
    greatest(0::bigint, net_p - paid_principal_paise) + greatest(0::bigint, lf - late_fee_waived_paise - paid_late_paise),
    is_future, fee_source
  from calc
  order by period_month asc, due_date asc, id asc;
$$;

-- Helper execute grants strictly needed by SECURITY INVOKER read functions
grant execute on function fee_private.calc_late_fee_paise(bigint, bigint, bigint, bigint, date, date, boolean, integer, text, bigint, bigint, boolean) to authenticated;

-- Lock down all public financial RPCs to authenticated callers only
revoke all on function public.upsert_fee_category(uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.upsert_billing_settings(uuid, text, bigint, text, text, text, integer, integer, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.set_late_fee_policy(uuid, text, boolean, integer, integer, text, bigint, bigint, boolean, date) from public, anon, authenticated, service_role;
revoke all on function public.upsert_fee_rule(uuid, text, text, text, uuid, bigint, date, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function public.create_student_concession(uuid, text, uuid, text, text, bigint, text, text, date, date, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.set_student_concession_status(uuid, text, uuid, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.create_one_time_charge(uuid, text, uuid, text, text, text, text, bigint, date) from public, anon, authenticated, service_role;
revoke all on function public.preview_monthly_fee_generation(uuid, text, text, uuid, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.execute_monthly_fee_generation(uuid, text, text, text, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.grant_fee_waiver(uuid, text, uuid, text, bigint, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.grant_late_fee_waiver(uuid, text, uuid, bigint, text, text) from public, anon, authenticated, service_role;
revoke all on function public.get_fee_configuration(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_fee_charge_late_preview(uuid, uuid, date) from public, anon, authenticated, service_role;
revoke all on function public.get_student_fee_charges(uuid, uuid, date) from public, anon, authenticated, service_role;

grant execute on function public.upsert_fee_category(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.upsert_billing_settings(uuid, text, bigint, text, text, text, integer, integer, integer, integer) to authenticated;
grant execute on function public.set_late_fee_policy(uuid, text, boolean, integer, integer, text, bigint, bigint, boolean, date) to authenticated;
grant execute on function public.upsert_fee_rule(uuid, text, text, text, uuid, bigint, date, text, uuid, bigint) to authenticated;
grant execute on function public.create_student_concession(uuid, text, uuid, text, text, bigint, text, text, date, date, text, boolean) to authenticated;
grant execute on function public.set_student_concession_status(uuid, text, uuid, bigint, text) to authenticated;
grant execute on function public.create_one_time_charge(uuid, text, uuid, text, text, text, text, bigint, date) to authenticated;
grant execute on function public.preview_monthly_fee_generation(uuid, text, text, uuid, uuid, integer) to authenticated;
grant execute on function public.execute_monthly_fee_generation(uuid, text, text, text, uuid, text, text, boolean) to authenticated;
grant execute on function public.grant_fee_waiver(uuid, text, uuid, text, bigint, text, text, text) to authenticated;
grant execute on function public.grant_late_fee_waiver(uuid, text, uuid, bigint, text, text) to authenticated;
grant execute on function public.get_fee_configuration(uuid) to authenticated;
grant execute on function public.get_fee_charge_late_preview(uuid, uuid, date) to authenticated;
grant execute on function public.get_student_fee_charges(uuid, uuid, date) to authenticated;
