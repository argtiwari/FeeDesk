#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Always start a new socket-only cluster. Never use a configured database URL.
dir=$(mktemp -d /tmp/fee-test.XXXXXXXX)
export TZ=Asia/Kolkata PGTZ=Asia/Kolkata
export PGHOST="$dir" PGUSER=postgres PGDATABASE=postgres PGPORT=5432
unset PGHOSTADDR PGSERVICE PGOPTIONS
initdb -D "$dir/data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
# Avoid LLVM compilation of one-off fixture plans in the disposable cluster only.
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-k $dir -h '' -c jit=off" -w start
trap 'pg_ctl -D "$dir/data" -m immediate -w stop; rm -rf -- "$dir"' EXIT
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
echo "PostgreSQL: $(sql -c 'select version()')"
migration=migrations/20261226000500_classes_batches_foundation.sql
migration_04b1=migrations/20261228000600_student_lifecycle.sql
migration_06b1=migrations/20261229000700_fee_generation_foundation.sql
migration_06b2=migrations/20261230000800_payment_ledger.sql
migration_06b3=migrations/20261231000900_financial_reports.sql
sql -1 -f tests/bootstrap.sql
for file in migrations/*.sql; do
  if [[ $file == migrations/20261224000400_account_settings.sql ]]; then source tests/upgrade_settings.sh; fi
  if [[ $file == "$migration" ]]; then source tests/upgrade.sh; fi
  if [[ $file == "$migration_04b1" ]]; then source tests/upgrade_04b1.sh; fi
  if [[ $file == "$migration_06b1" ]]; then source tests/upgrade_06b1.sh; fi
  if [[ $file == "$migration_06b2" ]]; then source tests/upgrade_06b2.sh; fi
  if [[ $file == "$migration_06b3" ]]; then source tests/upgrade_06b3.sh; fi
  sql -1 -f "$file"
done
for file in tests/access.sql tests/classes.sql tests/defense.sql tests/students.sql tests/fees.sql tests/payments.sql tests/reports.sql; do
  sql -1 -f "$file" >/dev/null
done

# Verify the competing backend blocks while the first transaction is open.
race_pair() {
  local label=$1 stmt1=$2 stmt2=$3 expect_err=$4 check=$5
  # Keep the first transaction open until the second actually queues behind it.
  # Use psql's own backend PID instead of a cluster-wide sleep observation.
  coproc holder { sql; }
  local first=$holder_PID input=${holder[1]} backend
  printf 'begin;\n\\o /dev/null\n%s\n\\o\nselect pg_backend_pid();\n' "$stmt1" >&"$input"
  read -r -t 60 backend <&"${holder[0]}"
  [[ $backend =~ ^[0-9]+$ ]]
  PGAPPNAME=fee_contender sql -c "$stmt2" >"$dir/second_result" 2>"$dir/second" &
  local second=$!
  local blocked=no
  for i in {1..100}; do
    if [[ $(sql -c "select count(*) from pg_stat_activity where application_name='fee_contender' and $backend = any(pg_blocking_pids(pid))") == 1 ]]; then
      blocked=yes
      break
    fi
    sleep .02
  done
  # This case must remain blocked beyond the two-second term.
  if [[ $label == expiry_during_payment ]]; then sleep 3; fi
  printf 'commit;\n\\q\n' >&"$input"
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
  if [[ $label == numbering || $label == approval || $label == idempotent_admit ]]; then expected=''; fi
  race_pair "$label" "$setup ${insert//CANDIDATE/5}" "$setup ${insert//CANDIDATE/6}" "$expected" "$check"
}

tenant_a=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
tenant_b=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
admin_a="set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';"
admin_b="set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';"

# Last-seat Free plan admission race (49/49) via admit_student RPC.
race admissions "$admin_a" \
  "select public.admit_student('$tenant_a','race-adm-CANDIDATE','$tenant_a','Race CANDIDATE','Guardian','980000000CANDIDATE',current_date,'RACE-CANDIDATE');" \
  "select count(*)=49 from students where active and institute_id='$tenant_a'"

# Accountant activation race (Starter limit = 1).
race accountants "set role service_role;" \
  "insert into institute_memberships select institute_id,
    lpad('CANDIDATE',32,'0')::uuid, 'accountant','active'
   from institute_subscriptions where institute_id='$tenant_b' and plan_code='starter';" \
  "select count(*)=1 from institute_memberships where institute_id='$tenant_b' and status='active' and role='accountant'"

# Concurrent automatic STU-XXXX numbering race via admit_student RPC.
race numbering "$admin_b" \
  "select public.admit_student('$tenant_b','race-num-CANDIDATE','$tenant_b','Concurrent CANDIDATE','Guardian','980000000CANDIDATE');" \
  "select array_agg(student_id order by student_id)=array['STU-0004','STU-0005'] from students where name like 'Concurrent %'"

# Concurrent same-key idempotency retry race -> 1 student, 1 event, second returns replayed=true.
race_pair idempotent_admit \
  "$admin_b select public.admit_student('$tenant_b','race-idem-00001','$tenant_b','Idem Student','Guardian','9811223344',current_date,'IDEM-001');" \
  "$admin_b select public.admit_student('$tenant_b','race-idem-00001','$tenant_b','Idem Student','Guardian','9811223344',current_date,'IDEM-001');" \
  "" \
  "select (select count(*)=1 from students where student_id='IDEM-001') and (select count(*)=1 from student_enrollment_events e join students s on s.id=e.student_id where s.student_id='IDEM-001' and e.event_type='admitted')"

grep -q '"replayed": true' "$dir/second_result"

# Phase 05B.1/04B.1 concurrency checks: last batch seat + admission vs archive (both orders).
cap_batch=$(sql -c "select id from public.batches where institute_id='$tenant_b' and name='Cap Two'")
race batch_capacity "$admin_b" \
  "select public.admit_student('$tenant_b','race-cap-CANDIDATE','$cap_batch','BatchRace CANDIDATE','Parent','987654321CANDIDATE',current_date,'BR-CANDIDATE');" \
  "select count(*)=2 from public.students where active and batch_id='$cap_batch'"

cls_b=$(sql -c "select id from public.classes where institute_id='$tenant_b' and name='Senior Youth'")
arch_a=$(sql -c "$admin_b select (public.create_batch('$tenant_b','$tenant_b','$cls_b','ArchRace1')).id;" | tail -n1)
arch_b=$(sql -c "$admin_b select (public.create_batch('$tenant_b','$tenant_b','$cls_b','ArchRace2')).id;" | tail -n1)

race_pair admit_then_archive \
  "$admin_b select public.admit_student('$tenant_b','race-aa-0000001','$arch_a','ArchRace','Parent','9876543210',current_date,'AR-001');" \
  "$admin_b select public.set_batch_status('$tenant_b','$arch_a','archived');" \
  "active students" \
  "select (select status='active' from public.batches where id='$arch_a') and (select count(*)=1 from public.students where active and batch_id='$arch_a')"

race_pair archive_then_admit \
  "$admin_b select public.set_batch_status('$tenant_b','$arch_b','archived');" \
  "$admin_b select public.admit_student('$tenant_b','race-ab-0000001','$arch_b','ArchRace Two','Parent','9876543299',current_date,'AR-002');" \
  "archived batch" \
  "select (select status='archived' from public.batches where id='$arch_b') and (select count(*)=0 from public.students where active and batch_id='$arch_b')"

resize=$(sql -c "$admin_b select (create_batch('$tenant_b','$tenant_b','$cls_b','Resize',false,null,null,null,2)).id")
admit_r1="$admin_b select public.admit_student('$tenant_b','race-rsz-000001','$resize','Enrolled 1','Parent','9876543210');"
admit_r2="$admin_b select public.admit_student('$tenant_b','race-rsz-000002','$resize','Enrolled 2','Parent','9876543211');"
shrink="$admin_b select update_batch('$tenant_b','$resize','Resize',false,null,null,null,1,null);"
sql -c "$admit_r1" >/dev/null
race_pair admit_then_shrink "$admit_r2" "$shrink" 'Capacity cannot be less' \
  "select capacity=2 and (select count(*)=2 from students where batch_id='$resize' and active) from batches where id='$resize'"
r2_id=$(sql -c "select id from students where batch_id='$resize' and name='Enrolled 2'")
sql -c "$admin_b select public.deactivate_student('$tenant_b','race-rsz-de0001','$r2_id',current_date,'paused','Free seat',p_expected_version=>1);" >/dev/null
admit_r3="$admin_b select public.admit_student('$tenant_b','race-rsz-000003','$resize','Enrolled 3','Parent','9876543212');"
race_pair shrink_then_admit "$shrink" "$admit_r3" 'Batch capacity exceeded' \
  "select capacity=1 and (select count(*)=1 from students where batch_id='$resize' and active) from batches where id='$resize'"

# Opposing transfers (no deadlock thanks to subscription lock + id ASC batch locking).
opp_a=$(sql -c "$admin_b select (public.create_batch('$tenant_b','$tenant_b','$cls_b','OppA')).id")
opp_b=$(sql -c "$admin_b select (public.create_batch('$tenant_b','$tenant_b','$cls_b','OppB')).id")
stu_1=$(sql -c "$admin_b select (public.admit_student('$tenant_b','race-opp-s1-001','$opp_a','Opp One','Parent','9822001101')->'student'->>'id');")
stu_2=$(sql -c "$admin_b select (public.admit_student('$tenant_b','race-opp-s2-001','$opp_b','Opp Two','Parent','9822001102')->'student'->>'id');")
race_pair opposing_transfers \
  "$admin_b select public.transfer_student_batch('$tenant_b','race-opp-t1-001','$stu_1','$opp_b',current_date,'Swap A->B',p_expected_version=>1);" \
  "$admin_b select public.transfer_student_batch('$tenant_b','race-opp-t2-001','$stu_2','$opp_a',current_date,'Swap B->A',p_expected_version=>1);" \
  "" \
  "select (select batch_id='$opp_b' from students where id='$stu_1') and (select batch_id='$opp_a' from students where id='$stu_2')"

# Transfer vs Deactivation on the SAME student.
race_pair deactivate_then_transfer \
  "$admin_b select public.deactivate_student('$tenant_b','race-dt-de-0001','$stu_1',current_date,'paused','Leaving',p_expected_version=>2);" \
  "$admin_b select public.transfer_student_batch('$tenant_b','race-dt-tr-0001','$stu_1','$opp_a',current_date,'Late move',p_expected_version=>3);" \
  "Inactive students cannot be transferred" \
  "select not active from students where id='$stu_1'"

# Competing edits from the same version must serialize and preserve the winner.
race_pair same_version_edit \
  "$admin_b select public.update_student_profile('$tenant_b','edit-first-0001','$stu_2',2,'Winner','Parent','9822001102',current_date);" \
  "$admin_b select public.update_student_profile('$tenant_b','edit-second-0001','$stu_2',2,'Stale','Parent','9822001102',current_date);" \
  "Stale student update" \
  "select name='Winner' and version=3 and (select count(*)=1 from student_enrollment_events where student_id='$stu_2' and event_type='updated') from students where id='$stu_2'"

# Competing subscription and membership decisions must be observed after lock wait.
race_pair suspend_then_manage \
 "set role service_role; update institute_subscriptions set status='suspended' where institute_id='$tenant_b';" \
 "$admin_b select create_session('$tenant_b','Stale term','ongoing');" 'Access denied' \
 "select not exists(select from academic_sessions where name='Stale term')"
sql -c "set role service_role; update institute_subscriptions set status='active' where institute_id='$tenant_b'"

race_pair revoke_then_admit \
 "update institute_subscriptions set quota_revision=quota_revision+1 where institute_id='$tenant_b';
  update institute_memberships set status='suspended' where institute_id='$tenant_b' and role='admin';" \
 "$admin_b select public.admit_student('$tenant_b','race-rev-000001','$tenant_b','Stale member','Parent','9876543210');" 'Access denied' \
 "select not exists(select from students where name='Stale member')"
sql -c "update institute_memberships set status='active' where institute_id='$tenant_b' and role='admin'"

# B must commit while A still holds its subscription and numbering locks.
sql -c "begin; set role authenticated; set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
 select public.create_session('$tenant_a','Parallel Session A','ongoing');
 select public.deactivate_student('$tenant_a','parallel-free-seat',id,current_date,'paused',null,version)
   from students where student_id='S1';
 select public.admit_student('$tenant_a','race-par-a-0001','$tenant_a','Parallel A','Parent','9876543210');
 select pg_sleep(3); commit;" >"$dir/first" &
first=$!
for i in {1..100}; do
  if [[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]; then break; fi
  sleep .02
done
sql -c "$admin_b set lock_timeout='1s'; select public.admit_student('$tenant_b','race-par-b-0001','$tenant_b','Parallel B','Parent','9876543210');" >/dev/null
[[ $(sql -c "select count(*) from pg_stat_activity where wait_event='PgSleep'") == 1 ]]
wait "$first"
[[ $(sql -c "select exists(select from academic_sessions where name='Parallel Session A') and (select count(distinct institute_id)=2 from students where name in ('Parallel A','Parallel B'))") == t ]]
echo 'PASS concurrent independent institutes'

race approval "" \
  "select fee_private.approve_application(lpad('8',32,'0')::uuid,'8@example.com');" \
  "select count(*)=1 and (select count(*) from institutes where name='Test School')=1
   from institute_applications a join institute_memberships m using(institute_id,user_id)
   join institute_subscriptions s using(institute_id) join subscription_plans p on p.code=s.plan_code
   join audit_logs l using(institute_id) where l.operation='APPROVE' and m.role='admin'
   and m.status='active' and s.plan_code='free' and p.student_limit=49 and a.approved_at is not null and exists(select from profiles where id=a.user_id and mobile='9876543210') and exists(select from institutes where id=a.institute_id and city='Jamui')"

# Phase 06B.1 concurrency checks: generation, idempotency, rule edit, deactivation, waiver cap.
f1='f1111111-1111-1111-1111-111111111111'
f1_admin="set role authenticated; set request.jwt.claim.sub='f0000000-0000-0000-0000-000000000001';"
f1_hash_apr=$(sql -c "$f1_admin select public.preview_monthly_fee_generation('$f1','2026-04','institute',null,null,50)->>'preview_hash';" | tail -n1)

race_pair fee_gen_same_hash \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-a-0001','2026-04','institute',null,'$f1_hash_apr','manual',true);" \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-b-0001','2026-04','institute',null,'$f1_hash_apr','manual',true);" \
  "Stale fee generation preview" \
  "select count(*)>0 from public.fee_charges where institute_id='$f1' and period_month='2026-04'"

f1_hash_may=$(sql -c "$f1_admin select public.preview_monthly_fee_generation('$f1','2026-05','institute',null,null,50)->>'preview_hash';" | tail -n1)
race_pair fee_gen_idempotent_retry \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-idem-1','2026-05','institute',null,'$f1_hash_may','manual',true);" \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-idem-1','2026-05','institute',null,'$f1_hash_may','manual',true);" \
  "" \
  "select (select count(*)=1 from public.fee_generation_runs where institute_id='$f1' and period_month='2026-05')"
grep -q '"replayed": true' "$dir/second_result"

f1_hash_jun=$(sql -c "$f1_admin select public.preview_monthly_fee_generation('$f1','2026-06','institute',null,null,50)->>'preview_hash';" | tail -n1)
f1_cls=$(sql -c "select id from public.classes where institute_id='$f1' and name='Tuition Core'")
race_pair fee_rule_vs_generation \
  "$f1_admin select public.upsert_fee_rule('$f1','race-rule-jun1','tuition','class','$f1_cls',120000,'2026-06-01','June revision');" \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-jun-01','2026-06','institute',null,'$f1_hash_jun','manual',true);" \
  "Stale fee generation preview" \
  "select not exists(select 1 from public.fee_charges where institute_id='$f1' and period_month='2026-06')"

f1_hash_jul=$(sql -c "$f1_admin select public.preview_monthly_fee_generation('$f1','2026-07','institute',null,null,50)->>'preview_hash';" | tail -n1)
f1_bs_ver=$(sql -c "select version from public.institute_billing_settings where institute_id='$f1';")
race_pair billing_settings_vs_generation \
  "$f1_admin select public.upsert_billing_settings('$f1','race-bs-jul-01',$f1_bs_ver,'manual','calendar_month','pro_rata',7,15,3,500);" \
  "$f1_admin select public.execute_monthly_fee_generation('$f1','race-fg-jul-01','2026-07','institute',null,'$f1_hash_jul','manual',true);" \
  "Stale fee generation preview" \
  "select not exists(select 1 from public.fee_charges where institute_id='$f1' and period_month='2026-07')"

waiv_ch=$(sql -c "select id from public.fee_charges where institute_id='$f1' and period_month='2026-04' and original_paise - discount_paise - waiver_paise >= 50000 limit 1")
race_pair waiver_double_spend \
  "$f1_admin select public.grant_fee_waiver('$f1','race-waiv-a-01','$waiv_ch','full',null,'approved_absence','Race A');" \
  "$f1_admin select public.grant_fee_waiver('$f1','race-waiv-b-01','$waiv_ch','full',null,'approved_absence','Race B');" \
  "No unpaid principal remains" \
  "select (select count(*)=1 from public.fee_waivers where charge_id='$waiv_ch')"

# Phase 06B.2 concurrency checks: receipt numbering, same-dues race, idempotency,
# refund vs credit spend, reversal vs new payment, and double reversal.
p1='c1111111-1111-1111-1111-111111111111'
p1_admin="set role authenticated; set request.jwt.claim.sub='c0000000-0000-0000-0000-000000000001';"
p1_stu_a=$(sql -c "select id from public.students where institute_id='$p1' and name='Late Student'")
p1_stu_b=$(sql -c "select id from public.students where institute_id='$p1' and name='Settled Student'")
p1_stu_c=$(sql -c "select id from public.students where institute_id='$p1' and name='Credit Student'")

p1_hash_a=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_a','[{\"method\":\"Cash\",\"amount_paise\":5000}]'::jsonb,'oldest_first',null,false,true)->>'preview_hash';" | tail -n1)
p1_hash_b=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_b','[{\"method\":\"UPI\",\"amount_paise\":100000}]'::jsonb,'oldest_first',null,false,true)->>'preview_hash';" | tail -n1)
race_pair simultaneous_receipt_numbering \
  "$p1_admin select public.collect_payment('$p1','rc-num-a-0001','$p1_stu_a','[{\"method\":\"Cash\",\"amount_paise\":5000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_a',true);" \
  "$p1_admin select public.collect_payment('$p1','rc-num-b-0001','$p1_stu_b','[{\"method\":\"UPI\",\"amount_paise\":100000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_b',true);" \
  "" \
  "select count(distinct receipt_no)=2 from public.payments where institute_id='$p1' and ((student_id='$p1_stu_a' and total_received_paise=5000) or (student_id='$p1_stu_b' and total_received_paise=100000)) and status='completed'"

p1_hash_same=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":50000}]'::jsonb,'oldest_first',null,false,true)->>'preview_hash';" | tail -n1)
race_pair concurrent_same_dues \
  "$p1_admin select public.collect_payment('$p1','rc-same-a-001','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":50000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_same',true);" \
  "$p1_admin select public.collect_payment('$p1','rc-same-b-001','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":50000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_same',true);" \
  "Stale payment preview" \
  "$p1_admin select (public.get_financial_reconciliation('$p1')->>'is_balanced')::boolean"

p1_hash_idem=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":45000}]'::jsonb,'oldest_first',null,false,true)->>'preview_hash';" | tail -n1)
race_pair payment_idempotent_retry \
  "$p1_admin select public.collect_payment('$p1','rc-idem-00001','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":45000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_idem',true);" \
  "$p1_admin select public.collect_payment('$p1','rc-idem-00001','$p1_stu_b','[{\"method\":\"Cash\",\"amount_paise\":45000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_idem',true);" \
  "" \
  "select count(*)=1 from public.payments where institute_id='$p1' and total_received_paise=45000 and status='completed'"
grep -q '"replayed": true' "$dir/second_result"

# Create a ₹500 exam charge on Credit Student (who has ₹600 credit) so credit spend competes with ₹500 refund!
sql -c "$p1_admin select public.create_one_time_charge('$p1','rc-cr-exam-01','$p1_stu_c','exam','one_time',to_char((statement_timestamp() at time zone 'Asia/Kolkata')::date,'YYYY-MM'),'Race Exam Fee',50000);" >/dev/null
p1_ref_hash=$(sql -c "$p1_admin select public.preview_payment_refund('$p1','$p1_stu_c','credit_refund',50000)->>'preview_hash';" | tail -n1)
p1_cred_hash=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_c','[]'::jsonb,'oldest_first',null,true,true)->>'preview_hash';" | tail -n1)
race_pair refund_vs_credit_spend \
  "$p1_admin select public.approve_payment_refund('$p1','rc-rfd-cr-001','$p1_stu_c','credit_refund',50000,'Cash','Concurrent refund','$p1_ref_hash',null,null,null,'Approved refund',true);" \
  "$p1_admin select public.collect_payment('$p1','rc-use-cr-001','$p1_stu_c','[]'::jsonb,'oldest_first',null,true,true,'$p1_cred_hash',true);" \
  "Invalid|must be positive|exceeds|Stale" \
  "$p1_admin select (public.get_student_account_summary('$p1','$p1_stu_c')->>'credit_balance_paise')::bigint >= 0"

# Concurrent double reversal on the latest completed payment of Settled Student.
p1_rev_target=$(sql -c "select id from public.payments where institute_id='$p1' and student_id='$p1_stu_b' and status='completed' order by paid_at desc limit 1")
race_pair concurrent_double_reversal \
  "$p1_admin select public.reverse_payment('$p1','rc-drev-a-001','$p1_rev_target',1,'other','Race A','Cancelled',true);" \
  "$p1_admin select public.reverse_payment('$p1','rc-drev-b-001','$p1_rev_target',1,'other','Race B','Cancelled',true);" \
  "already cancelled|Stale payment" \
  "$p1_admin select (select status='cancelled' from public.payments where id='$p1_rev_target') and (public.get_financial_reconciliation('$p1')->>'is_balanced')::boolean"

# Reversal vs new payment on same student (serialized cleanly, balanced ledger).
p1_rev_t2=$(sql -c "select id from public.payments where institute_id='$p1' and student_id='$p1_stu_b' and status='completed' order by paid_at desc limit 1")
p1_hash_np=$(sql -c "$p1_admin select public.preview_payment_collection('$p1','$p1_stu_b','[{\"method\":\"UPI\",\"amount_paise\":35000}]'::jsonb,'oldest_first',null,false,true)->>'preview_hash';" | tail -n1)
race_pair reversal_vs_new_payment \
  "$p1_admin select public.reverse_payment('$p1','rc-rvnp-r-001','$p1_rev_t2',1,'other','Concurrent rev','Cancelled',true);" \
  "$p1_admin select public.collect_payment('$p1','rc-rvnp-p-001','$p1_stu_b','[{\"method\":\"UPI\",\"amount_paise\":35000}]'::jsonb,'oldest_first',null,false,true,'$p1_hash_np',true);" \
  "Stale payment preview" \
  "$p1_admin select (public.get_financial_reconciliation('$p1')->>'is_balanced')::boolean"

# Independent review concurrency races on P4:
# 1. Two concurrent ₹200 refunds against Payment A (₹300 cap) -> only one succeeds (₹100 left, never steals Payment B's ₹700).
p4='c4444444-4444-4444-4444-444444444444'
p4_admin="set role authenticated; set request.jwt.claim.sub='c0000000-0000-0000-0000-000000000041';"
p4_stu_rac=$(sql -c "select id from public.students where institute_id='$p4' and name='RaceCap Student'")
p4_chg_rac=$(sql -c "select id from public.fee_charges where institute_id='$p4' and student_id='$p4_stu_rac' limit 1")
p4_pay_a=$(sql -c "select id from public.payments where institute_id='$p4' and student_id='$p4_stu_rac' and total_received_paise=30000")
p4_pay_b=$(sql -c "select id from public.payments where institute_id='$p4' and student_id='$p4_stu_rac' and total_received_paise=70000")
p4_rhash_a=$(sql -c "$p4_admin select public.preview_payment_refund('$p4','$p4_stu_rac','advance_payment_refund',20000,'$p4_pay_a','$p4_chg_rac')->>'preview_hash';" | tail -n1)

race_pair concurrent_source_refund_cap \
  "$p4_admin select public.approve_payment_refund('$p4','p4-rc-ra-001','$p4_stu_rac','advance_payment_refund',20000,'Cash','Race A1','$p4_rhash_a','$p4_pay_a','$p4_chg_rac',null,'Approved refund',true);" \
  "$p4_admin select public.approve_payment_refund('$p4','p4-rc-ra-002','$p4_stu_rac','advance_payment_refund',20000,'Cash','Race A2','$p4_rhash_a','$p4_pay_a','$p4_chg_rac',null,'Approved refund',true);" \
  "exceeds remaining refundable allocation" \
  "$p4_admin select (select coalesce(sum(amount_paise),0)=20000 from public.payment_refunds where source_payment_id='$p4_pay_a') and (public.get_financial_reconciliation('$p4')->>'is_balanced')::boolean"

# 2. Concurrent refund vs reversal on Payment B (₹700) -> only one wins, ledger remains balanced.
p4_rhash_b=$(sql -c "$p4_admin select public.preview_payment_refund('$p4','$p4_stu_rac','advance_payment_refund',10000,'$p4_pay_b','$p4_chg_rac')->>'preview_hash';" | tail -n1)
race_pair concurrent_refund_vs_reversal \
  "$p4_admin select public.approve_payment_refund('$p4','p4-rc-rvr-rf','$p4_stu_rac','advance_payment_refund',10000,'UPI','Race Refund','$p4_rhash_b','$p4_pay_b','$p4_chg_rac',null,'Approved refund',true);" \
  "$p4_admin select public.reverse_payment('$p4','p4-rc-rvr-rv','$p4_pay_b',1,'other','Race Reversal','Cancelled',true);" \
  "refunds already exist|not found" \
  "$p4_admin select (select status='completed' from public.payments where id='$p4_pay_b') and (public.get_financial_reconciliation('$p4')->>'is_balanced')::boolean"

# Disposable Growth fixture permits two accountants without changing any plan limits.
acct_a=c0000000-0000-0000-0000-000000000002
acct_b=c0000000-0000-0000-0000-000000000003
sql -c "update institute_subscriptions set plan_code='growth' where institute_id='$p1';
  update institute_memberships set status='active' where institute_id='$p1' and user_id='$acct_b';"
actor_a="set role authenticated; set request.jwt.claim.sub='$acct_a';"
actor_b="set role authenticated; set request.jwt.claim.sub='$acct_b';"
spend="'$p1_stu_c','[]','oldest_first',null,true,true"
h=$(sql -c "$actor_a select public.preview_payment_collection('$p1',$spend)->>'preview_hash'")
race_pair two_accountants_credit \
  "$actor_a select public.collect_payment('$p1','acct-spend-a',$spend,'$h',true);" \
  "$actor_b select public.collect_payment('$p1','acct-spend-b',$spend,'$h',true);" \
  "must be positive|Stale" \
  "$p1_admin select (public.get_student_account_summary('$p1','$p1_stu_c')->>'credit_balance_paise')::bigint=0
    and (public.get_financial_reconciliation('$p1')->>'is_balanced')::boolean"

# The payment holds a membership share lock to commit. Suspension must wait.
cash="'$p1_stu_c','[{\"method\":\"Cash\",\"amount_paise\":17}]','oldest_first',null,false,true"
h=$(sql -c "$actor_a select public.preview_payment_collection('$p1',$cash)->>'preview_hash'")
race_pair payment_then_suspension \
  "$actor_a select public.collect_payment('$p1','acct-before-suspend',$cash,'$h',true);" \
  "update institute_memberships set status='suspended' where institute_id='$p1' and user_id='$acct_a';" \
  "" \
  "select count(*)=1 from payments where institute_id='$p1' and collected_by='$acct_a' and total_received_paise=17"

# Expiry after subscription validation but before the student lock is acquired.
h=$(sql -c "$actor_b select public.preview_payment_collection('$p1',$cash)->>'preview_hash'")
sql -c "update institute_subscriptions set expires_at=clock_timestamp()+interval '2 seconds' where institute_id='$p1';"
race_pair expiry_during_payment \
  "select id from students where institute_id='$p1' and id='$p1_stu_c' for update;" \
  "$actor_b select public.collect_payment('$p1','acct-after-expiry',$cash,'$h',true,false,true);" \
  "Access denied" \
  "$actor_b select (public.get_financial_reconciliation('$p1')->>'is_balanced')::boolean
    and not exists (select from payments where institute_id='$p1' and collected_by='$acct_b')"
