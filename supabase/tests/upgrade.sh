# Sourced only by run.sh in the private test cluster. Clone the pre-00500 schema.
sql -c "create database legacy template postgres"
legacy() { sql -d legacy "$@"; }
legacy -1 -f tests/legacy.sql
preflight() {
  legacy -1 -c 'set transaction read only' -f verification/preflight_05b1.sql >"$dir/preflight"
}
# Snapshot even the deliberately incompatible rows, then verify rollback across connections.
failed_upgrade() {
  local fixture=$1 expected=$2 cleanup=$3
  legacy -c "$fixture"
  preflight
  if [[ $expected == *duplicate* ]]; then grep -q 'cafe test' "$dir/preflight"; fi
  local before
  before=$(legacy -c "$fingerprint")
  if legacy -1 -f "$migration" 2>"$dir/rejected"; then
    echo "Expected migration rejection: $expected"; exit 1
  fi
  grep -Fqi "$expected" "$dir/rejected" || { cat "$dir/rejected"; exit 1; }
  [[ $(legacy -c "$fingerprint") == "$before" ]]
  [[ $(legacy -c "select to_regclass('public.classes') is null and to_regprocedure('fee_private.normalize_label(text)') is null") == t ]]
  legacy -c "$cleanup"
  echo "PASS upgrade rollback: $expected"
}
fingerprint="select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from academic_sessions t;
 select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from batches t;
 select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from students t;
 select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from institute_subscriptions t;
 select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from audit_logs t;"
failed_upgrade "insert into academic_sessions select id,gen_random_uuid(),'X',current_date,current_date from institutes" \
  'names outside' "delete from academic_sessions where name='X'"
failed_upgrade "insert into academic_sessions select id,gen_random_uuid(),n,current_date,current_date from institutes cross join (values ('Cafe Test'),(E'\\tCAFE   test\\n')) v(n)" \
  'duplicate normalized academic_sessions' "delete from academic_sessions where name ilike '%cafe%'"
failed_upgrade "insert into batches select institute_id,gen_random_uuid(),id,n from academic_sessions cross join (values ('Cafe Test'),(E'\\tCAFE   test\\n')) v(n)" \
  'duplicate normalized batch' "delete from batches where name ilike '%cafe%'"
# Force an error AFTER ALTER, class creation, backfill, FK and audit writes.
failed_upgrade 'create index batches_unique_name on batches(name)' \
  'batches_unique_name" already exists' 'drop index batches_unique_name'
preflight
legacy -1 -f "$migration"
legacy -1 -f tests/upgrade.sql
