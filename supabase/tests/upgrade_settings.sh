# Sourced only from run.sh, inside the disposable cluster before 00400.
sql -c 'create database settings_upgrade template postgres'
settings_sql() { sql -d settings_upgrade "$@"; }
settings_sql -1 -f tests/assertions.sql -f tests/onboarding.sql \
  -c "select fee_private.approve_application(lpad('8',32,'0')::uuid,'8@example.com')" >/dev/null
# A conflicting private bucket must roll back the backfill and column additions.
settings_sql -c "insert into storage.buckets(id,name,public) values ('institute-logos','institute-logos',false)"
if settings_sql -1 -f "$file" 2>"$dir/settings_failure"; then
  echo "Expected existing bucket to block 00400"; exit 1
fi
grep -q 'buckets_pkey' "$dir/settings_failure"
[[ $(settings_sql -c "select not exists(select from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='mobile')") == t ]]
settings_sql -c "delete from storage.buckets where id='institute-logos'"
settings_sql -1 -f "$file"
[[ $(settings_sql -c "select count(*)=1 from institute_applications a
 join profiles p on p.id=a.user_id join institutes i on i.id=a.institute_id
 join institute_memberships m on m.user_id=p.id and m.institute_id=i.id
 where a.approved_at is not null and p.mobile=a.mobile and i.city=a.city
 and i.region=a.region and i.institute_type=a.institute_type and i.official_phone is null
 and m.status='active' and m.role='admin'") == t ]]
echo "PASS 00400 rollback and legacy approved account backfill"
