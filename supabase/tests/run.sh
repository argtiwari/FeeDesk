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
echo "PostgreSQL: $(sql -c 'select version()')"
migration=migrations/20261226000500_classes_batches_foundation.sql
sql -1 -f tests/bootstrap.sql
for file in migrations/*.sql; do
  if [[ $file == "$migration" ]]; then source tests/upgrade.sh; fi
  sql -1 -f "$file"
done
for file in tests/access.sql tests/classes.sql tests/defense.sql; do
  sql -1 -f "$file" >/dev/null
done

# Verify the competing backend blocks while the first transaction is open.
race_pair() {
  local label=$1 stmt1=$2 stmt2=$3 expect_err=$4 check=$5
  sql -c "begin; $stmt1 select pg_sleep(3); commit;" >"$dir/first" &
  local first=$!
  for i in {1..100}; do
    if [[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]; then break; fi
    sleep .02
  done
  sql -c "$stmt2" 2>"$dir/second" &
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
  if [[ -z $expect_err ]]; then
    wait "$second"
  elif wait "$second"; then
    echo "Unexpected success in $label"
    exit 1
  else
    grep -qiE "$expect_err" "$dir/second" || { cat "$dir/second"; exit 1; }
  fi
  [[ $blocked == yes && $(sql -c "$check") == t ]]
  echo "PASS concurrent $label"
}

race() {
  local label=$1 setup=$2 insert=$3 check=$4 expected='(limit|capacity) exceeded'
  if [[ $label == numbering || $label == approval ]]; then expected=''; fi
  race_pair "$label" "$setup ${insert//CANDIDATE/5}" "$setup ${insert//CANDIDATE/6}" "$expected" "$check"
}
race admissions "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';" \
  "insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id)
   select institute_id,gen_random_uuid()::text,'Race','Guardian','0000000000',id from batches where id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';" \
  "select count(*)=49 from students where active and institute_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'"
race accountants "set role service_role;" \
  "insert into institute_memberships select institute_id,
    lpad('CANDIDATE',32,'0')::uuid, 'accountant','active'
   from institute_subscriptions where plan_code='starter';" \
  "select count(*)=1 from institute_memberships where status='active' and role='accountant'"
race numbering "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';" \
  "insert into students(institute_id,name,guardian_name,mobile,batch_id)
   select institute_id,'Concurrent','Guardian','0000000000',id from batches where id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';" \
  "select array_agg(student_id order by student_id)=array['STU-0004','STU-0005'] from students where name='Concurrent'"

# Phase 05B.1 concurrency checks: last batch seat + admission vs archive (both orders).
cap_batch=$(sql -c "select id from public.batches where institute_id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and name='Cap Two'")
race batch_capacity "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';" \
  "insert into public.students(institute_id,student_id,name,guardian_name,mobile,batch_id)
   values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','BR-'||'CANDIDATE','BatchRace','Parent','9876543210','$cap_batch');" \
  "select count(*)=2 from public.students where active and batch_id='$cap_batch'"

cls_b=$(sql -c "select id from public.classes where institute_id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and name='Senior Youth'")
arch_a=$(sql -c "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; select (public.create_batch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','$cls_b','ArchRace1')).id;" | tail -n1)
arch_b=$(sql -c "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; select (public.create_batch('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','$cls_b','ArchRace2')).id;" | tail -n1)

race_pair admit_then_archive \
  "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; insert into public.students(institute_id,student_id,name,guardian_name,mobile,batch_id) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','AR-001','ArchRace','Parent','9876543210','$arch_a');" \
  "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; select public.set_batch_status('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','$arch_a','archived');" \
  "active students" \
  "select (select status='active' from public.batches where id='$arch_a') and (select count(*)=1 from public.students where active and batch_id='$arch_a')"

race_pair archive_then_admit \
  "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; select public.set_batch_status('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','$arch_b','archived');" \
  "set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002'; insert into public.students(institute_id,student_id,name,guardian_name,mobile,batch_id) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','AR-002','ArchRace','Parent','9876543210','$arch_b');" \
  "archived batch" \
  "select (select status='archived' from public.batches where id='$arch_b') and (select count(*)=0 from public.students where active and batch_id='$arch_b')"

tenant=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
admin="set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';"
resize=$(sql -c "$admin select (create_batch('$tenant','$tenant','$cls_b','Resize',false,null,null,null,2)).id")
admit="$admin insert into students(institute_id,name,guardian_name,mobile,batch_id)
 values ('$tenant','Enrolled','Parent','9876543210','$resize');"
shrink="$admin select update_batch('$tenant','$resize','Resize',false,null,null,null,1,null);"
sql -c "$admit"
race_pair admit_then_shrink "$admit" "$shrink" 'Capacity cannot be less' \
  "select capacity=2 and (select count(*)=2 from students where batch_id='$resize' and active) from batches where id='$resize'"
sql -c "$admin update students set active=false where batch_id='$resize' and student_id='STU-0007';"
race_pair shrink_then_admit "$shrink" "$admit" 'Batch capacity exceeded' \
  "select capacity=1 and (select count(*)=1 from students where batch_id='$resize' and active) from batches where id='$resize'"

# Competing subscription and membership decisions must be observed after lock wait.
race_pair suspend_then_manage \
 "set role service_role; update institute_subscriptions set status='suspended' where institute_id='$tenant';" \
 "$admin select create_session('$tenant','Stale term','ongoing');" 'Access denied' \
 "select not exists(select from academic_sessions where name='Stale term')"
sql -c "set role service_role; update institute_subscriptions set status='active' where institute_id='$tenant'"
race_pair revoke_then_admit \
 "update institute_subscriptions set quota_revision=quota_revision+1 where institute_id='$tenant';
  update institute_memberships set status='suspended' where institute_id='$tenant' and role='admin';" \
 "$admin insert into students(institute_id,name,guardian_name,mobile,batch_id)
   values ('$tenant','Stale member','Parent','9876543210','$tenant');" 'Access denied' \
 "select not exists(select from students where name='Stale member')"
sql -c "update institute_memberships set status='active' where institute_id='$tenant' and role='admin'"

# B must commit while A still holds its subscription and numbering locks.
sql -c "begin; set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
 insert into students(institute_id,name,guardian_name,mobile,batch_id,active)
 select id,'Parallel A','Parent','9876543210',id,false from batches where name='Morning';
 select pg_sleep(3); commit;" >"$dir/first" &
first=$!
for i in {1..100}; do
  if [[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]; then break; fi
  sleep .02
done
sql -c "$admin set lock_timeout='1s'; insert into students(institute_id,name,guardian_name,mobile,batch_id)
 values ('$tenant','Parallel B','Parent','9876543210','$tenant');"
[[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]
wait "$first"
[[ $(sql -c "select count(distinct institute_id) from students where name in ('Parallel A','Parallel B')") == 2 ]]
echo 'PASS concurrent independent institutes'

race approval "" \
  "select fee_private.approve_application(lpad('8',32,'0')::uuid,'8@example.com');" \
  "select count(*)=1 and (select count(*) from institutes where name='Test School')=1
   from institute_applications a join institute_memberships m using(institute_id,user_id)
   join institute_subscriptions s using(institute_id) join subscription_plans p on p.code=s.plan_code
   join audit_logs l using(institute_id) where l.operation='APPROVE' and m.role='admin'
   and m.status='active' and s.plan_code='free' and p.student_limit=49 and a.approved_at is not null"
