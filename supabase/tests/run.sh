#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Always start a new socket-only cluster. Never use a configured database URL.
dir=$(mktemp -d /tmp/fee-test.XXXXXXXX)
export PGHOST="$dir" PGUSER=postgres PGDATABASE=postgres PGPORT=5432
unset PGHOSTADDR PGSERVICE PGOPTIONS
initdb -D "$dir/data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-k $dir -h ''" -w start
trap 'pg_ctl -D "$dir/data" -m immediate -w stop; rm -rf -- "$dir"' EXIT
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
for file in tests/bootstrap.sql migrations/*.sql tests/access.sql; do
  sql -1 -f "$file" >/dev/null
done

# Verify the competing backend blocks while the first transaction is open.
race() {
  local label=$1 setup=$2 insert=$3 check=$4
  sql -c "begin; $setup ${insert//CANDIDATE/5}
    select pg_sleep(3); commit;" >"$dir/first" &
  local first=$!
  for i in {1..100}; do
    if [[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]; then break; fi
    sleep .02
  done
  sql -c "$setup ${insert//CANDIDATE/6}" 2>"$dir/second" &
  local second=$!
  local blocked=no
  for i in {1..100}; do
    if [[ $(sql -c 'select count(*) from pg_stat_activity where cardinality(pg_blocking_pids(pid))>0') == 1 ]]; then
      blocked=yes
      break
    fi
    sleep .02
  done
  wait "$first"
  if [[ $label == numbering || $label == approval ]]; then
    wait "$second"
  elif wait "$second"; then
    echo "Unexpected second admission"
    exit 1
  else
    grep -qi "limit exceeded" "$dir/second"
  fi
  [[ $blocked == yes && $(sql -c "$check") == t ]]
  echo "PASS concurrent $label"
}
race admissions "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';" \
  "insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
   select id,gen_random_uuid()::text,'Race','Guardian','0000000000',id from batches;" \
  "select count(*)=49 from students where active and institute_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'"
race accountants "set role service_role;" \
  "insert into institute_memberships select institute_id,
    lpad('CANDIDATE',32,'0')::uuid, 'accountant','active'
   from institute_subscriptions where plan_code='starter';" \
  "select count(*)=1 from institute_memberships where status='active' and role='accountant'"
race numbering "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';" \
  "insert into students(institute_id,name,guardian_name,mobile,batch_id)
   select id,'Concurrent','Guardian','0000000000',id from batches;" \
  "select array_agg(student_id order by student_id)=array['STU-0004','STU-0005'] from students where name='Concurrent'"
race approval "" \
  "select fee_private.approve_application(lpad('8',32,'0')::uuid,'8@example.com');" \
  "select count(*)=1 and (select count(*) from institutes where name='Test School')=1
   from institute_applications a join institute_memberships m using(institute_id,user_id)
   join institute_subscriptions s using(institute_id) join subscription_plans p on p.code=s.plan_code
   join audit_logs l using(institute_id) where l.operation='APPROVE' and m.role='admin'
   and m.status='active' and s.plan_code='free' and p.student_limit=49 and a.approved_at is not null and exists(select from profiles where id=a.user_id and mobile='9876543210') and exists(select from institutes where id=a.institute_id and city='Jamui')"
