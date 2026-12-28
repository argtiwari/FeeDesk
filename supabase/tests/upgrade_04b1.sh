# Sourced only by run.sh in the private test cluster.
# Rehearses upgrading a populated pre-00600 (post-00500) database to Phase 04B.1
# by cloning the already-upgraded `legacy` database created by upgrade.sh.
sql -c "create database legacy_04b1 template legacy"
legacy4() { sql -d legacy_04b1 "$@"; }

# Read-only preflight check must succeed inside READ ONLY transaction.
legacy4 -1 -c 'set transaction read only' -f verification/preflight_04b1.sql >"$dir/preflight_04b1"
grep -q 'student_id_collisions' "$dir/preflight_04b1"
echo "PASS read-only preflight_04b1.sql"

fp4="select jsonb_agg(t order by id) from (select id,institute_id,student_id,name,guardian_name,
  mobile,batch_id,admitted_on,active,created_at,updated_at from public.students) t;
  select jsonb_agg(n order by institute_id) from fee_private.student_numbers n;
  select jsonb_agg(l order by id) from public.audit_logs l;
  select jsonb_agg(t order by institute_id) from public.institute_subscriptions t;"
before4=$(legacy4 -c "$fp4")

# Forced migration failure after ALTER rolls back completely with unchanged student identities.
legacy4 -c "create function public.student_counts(uuid,uuid) returns int language sql as 'select 1'"
if legacy4 -1 -f "$migration_04b1" 2>"$dir/rejected_04b1"; then
  echo "Expected 04B.1 migration failure rollback test"; exit 1
fi
grep -Fqi 'student_counts' "$dir/rejected_04b1" || { cat "$dir/rejected_04b1"; exit 1; }
[[ $(legacy4 -c "$fp4") == "$before4" ]]
[[ $(legacy4 -c "select has_column_privilege('authenticated','public.students','name','UPDATE')") == t ]]
[[ $(legacy4 -c "select to_regclass('public.student_enrollment_events') is null") == t ]]
legacy4 -c "drop function public.student_counts(uuid,uuid)"
echo "PASS upgrade rollback: 20261228000600_student_lifecycle.sql"

# Clean upgrade preserves all student values and creates honest baseline events (effective_date IS NULL).
legacy4 -1 -f "$migration_04b1"
[[ $(legacy4 -c "$fp4") == "$before4" ]]
legacy4 -1 -f tests/upgrade_04b1.sql
