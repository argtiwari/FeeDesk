# Sourced only by run.sh in the private test cluster.
# Rehearses upgrading a populated pre-00600 (post-00500) database to Phase 04B.1.
sql -c "create database legacy_04b1 template postgres"
legacy4() { sql -d legacy_04b1 "$@"; }

# Bootstrap + apply all migrations UP TO 00500, seed legacy students (active + inactive).
legacy4 -1 -f tests/bootstrap.sql
for f in migrations/*.sql; do
  if [[ $f == "$migration" ]]; then break; fi
  legacy4 -1 -f "$f"
done
legacy4 -1 -f tests/legacy.sql
legacy4 -1 -f "$migration"

# Read-only preflight check must succeed inside READ ONLY transaction.
legacy4 -1 -c 'set transaction read only' -f verification/preflight_04b1.sql >"$dir/preflight_04b1"
grep -q 'student_id_collisions' "$dir/preflight_04b1"
echo "PASS read-only preflight_04b1.sql"

fp4="select jsonb_agg(jsonb_build_object('id',id,'student_id',student_id,'name',name,'guardian_name',guardian_name,'mobile',mobile,'batch_id',batch_id,'admitted_on',admitted_on,'active',active) order by id) from public.students;"
before4=$(legacy4 -c "$fp4")

# Forced migration failure after ALTER rolls back completely with unchanged student identities.
legacy4 -c "create index students_dup_lookup on public.students(name)"
if legacy4 -1 -f "$migration_04b1" 2>"$dir/rejected_04b1"; then
  echo "Expected 04B.1 migration failure rollback test"; exit 1
fi
grep -Fqi 'students_dup_lookup' "$dir/rejected_04b1" || { cat "$dir/rejected_04b1"; exit 1; }
[[ $(legacy4 -c "$fp4") == "$before4" ]]
[[ $(legacy4 -c "select to_regclass('public.student_enrollment_events') is null") == t ]]
legacy4 -c "drop index students_dup_lookup"
echo "PASS upgrade rollback: 20261228000600_student_lifecycle.sql"

# Clean upgrade preserves all student values and creates honest baseline events (effective_date IS NULL).
legacy4 -1 -f "$migration_04b1"
[[ $(legacy4 -c "$fp4") == "$before4" ]]
legacy4 -1 -f tests/upgrade_04b1.sql
