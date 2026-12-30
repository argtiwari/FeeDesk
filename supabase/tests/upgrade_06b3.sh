# Sourced only by run.sh in the private test cluster.
# Rehearses upgrading a POPULATED post-000800 database (`legacy_06b3`) to Phase 06B.3
# (`20261231000900_financial_reports.sql`), verifying preflight, forced rollback,
# exact preservation of prior tables, and post-upgrade dashboard/report execution.
sql -c "create database legacy_06b3 template legacy_06b1"
legacy8() { sql -d legacy_06b3 "$@"; }
legacy8 -1 -f "$migration_06b2"
legacy8 -1 -f tests/report_seed.sql

fp8="
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.students t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.fee_charges t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.institute_id, t.id), '[]'::jsonb) from public.payments t;
  select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from public.payment_allocations t;
  select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from public.receipt_snapshots t;
  select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from public.payment_splits t;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.code), '[]'::jsonb) from public.subscription_plans t;
"
before8=$(legacy8 -c "$fp8")

legacy8 -1 -c 'set transaction read only' -f verification/preflight_06b3.sql >"$dir/preflight_06b3"
grep -q 'starter|250' "$dir/preflight_06b3"
echo "PASS read-only preflight_06b3.sql on populated legacy DB"

legacy8 -c "create function public.get_pending_reminders_batch(uuid, date, uuid, uuid, text, boolean, uuid, integer) returns int language sql as 'select 1'"
if legacy8 -1 -f "$migration_06b3" 2>"$dir/rejected_06b3"; then
  echo "Expected 06B.3 migration failure rollback test"
  exit 1
fi
grep -Fqi 'get_pending_reminders_batch' "$dir/rejected_06b3" || { cat "$dir/rejected_06b3"; exit 1; }
[[ $(legacy8 -c "$fp8") == "$before8" ]]
[[ $(legacy8 -c "select to_regproc('public.get_financial_dashboard') is null") == t ]]
legacy8 -c "drop function public.get_pending_reminders_batch(uuid, date, uuid, uuid, text, boolean, uuid, integer)"
echo "PASS populated upgrade rollback: 20261231000900_financial_reports.sql"

legacy8 -1 -f "$migration_06b3"
[[ $(legacy8 -c "$fp8") == "$before8" ]]
legacy8 -1 -f tests/upgrade_06b3.sql >/dev/null
sql -c "drop database legacy_06b3"
