# Sourced only by run.sh in the private test cluster.
# Rehearses upgrading a POPULATED post-000700 database (`legacy_06b1`)
# to Phase 06B.2 (`20261230000800_payment_ledger.sql`), verifying exact JSONB equality
# across every prior table (incl. fee_charges!), read-only preflight, forced rollback,
# and post-upgrade payment collection & reconciliation.
sql -c "create database legacy_06b2 template legacy_06b1"
legacy7() { sql -d legacy_06b2 "$@"; }

# Generate real fee charges in legacy_06b2 BEFORE upgrading to 06B.2 so financial rows exist pre-upgrade!
legacy7 -1 -c "
  set role authenticated;
  set request.jwt.claim.sub = 'e0000000-0000-0000-0000-000000000001';
  do \$\$
  declare
    v_inst uuid;
    v_prev jsonb;
    v_ym text := to_char((statement_timestamp() at time zone 'Asia/Kolkata')::date, 'YYYY-MM');
  begin
    select institute_id into v_inst from public.institute_memberships
      where user_id = 'e0000000-0000-0000-0000-000000000001' limit 1;
    v_prev := public.preview_monthly_fee_generation(v_inst, v_ym, 'institute', null, null, 50);
    perform public.execute_monthly_fee_generation(v_inst, 'pre06b2-gen-1', v_ym, 'institute', null, v_prev->>'preview_hash', 'manual', true);
  end \$\$;
  reset role;
"

fp7="
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.students t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.classes t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.batches t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.fee_charges t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.fee_generation_runs t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.code), '[]'::jsonb) from public.subscription_plans t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.financial_audit_logs t;
"
before7=$(legacy7 -c "$fp7")

# 1. Read-only preflight must succeed inside READ ONLY transaction.
legacy7 -1 -c 'set transaction read only' -f verification/preflight_06b2.sql >"$dir/preflight_06b2"
grep -q 'starter|250' "$dir/preflight_06b2"
echo "PASS read-only preflight_06b2.sql on populated legacy DB"

# 2. Forced transactional failure near end of 000800 (after tables, indexes, triggers, RLS).
legacy7 -c "create function public.get_pending_reminder_payload(uuid, uuid, date) returns int language sql as 'select 1'"
if legacy7 -1 -f "$migration_06b2" 2>"$dir/rejected_06b2"; then
  echo "Expected 06B.2 migration failure rollback test"
  exit 1
fi
grep -Fqi 'get_pending_reminder_payload' "$dir/rejected_06b2" || { cat "$dir/rejected_06b2"; exit 1; }
[[ $(legacy7 -c "$fp7") == "$before7" ]]
[[ $(legacy7 -c "select to_regclass('public.payments') is null and to_regclass('public.receipt_snapshots') is null and to_regclass('public.student_credit_ledger') is null") == t ]]
legacy7 -c "drop function public.get_pending_reminder_payload(uuid, uuid, date)"
echo "PASS populated upgrade rollback: 20261230000800_payment_ledger.sql"

# 3. Clean upgrade preserves exact JSONB snapshots of every legacy table incl. fee_charges.
legacy7 -1 -f "$migration_06b2"
[[ $(legacy7 -c "$fp7") == "$before7" ]]
legacy7 -1 -f tests/upgrade_06b2.sql >/dev/null
sql -c "drop database legacy_06b2"
