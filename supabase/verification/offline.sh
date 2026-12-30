#!/usr/bin/env bash
# Local regression for the release boundary and generated operator SQL.
# Does not load check.mjs, open TCP listeners or use hosted credentials.
set -euo pipefail
cd "$(dirname "$0")"
here=$PWD
dir=$(mktemp -d /tmp/mfd-rehearse.XXXXXXXX)
export TMPDIR="$dir" PGHOST="$dir" PGUSER=postgres PGDATABASE=postgres PGPORT=5432
unset PGHOSTADDR PGSERVICE PGOPTIONS
initdb -D "$dir/data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-k $dir -h ''" -w start
trap 'pg_ctl -D "$dir/data" -m immediate -w stop; rm -rf -- "$dir"' EXIT
sql() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
reject() {
  if sql -f "$1" 2>"$dir/error"; then echo "Unexpected success: $1"; exit 1; fi
  grep -Fq "$2" "$dir/error"
}
sql -1 -f ../tests/bootstrap.sql
sql -c 'create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,name text)'
for end in 00400 00500 00600; do
  root=$(node bundle.mjs "$end")
  files=("$root"/supabase/migrations/*.sql)
  [[ ${#files[@]} == $((10#$end / 100)) && ${files[-1]} == *"$end"_*.sql ]]
done
if node bundle.mjs 00700 2>/dev/null; then exit 1; fi
for path in "${files[@]}"; do
  f=$(basename "$path" .sql)
  if [[ $f == *00500_* ]]; then sql -f preflight_05b1.sql >/dev/null; fi
  if [[ $f == *00600_* ]]; then sql -f preflight_04b1.sql >/dev/null; fi
  sql -1 -f "$path"
  sql -c "insert into supabase_migrations.schema_migrations values ('${f%%_*}','${f#*_}')"
  if [[ $f != *00100_* ]]; then sql -f ledger.sql >"$dir/result"; fi
done
[[ $(grep -c '|recorded$' "$dir/result") == 6 ]]
cd "$dir"
run=$(node "$here/prepare.mjs" aaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbb)
cd "$run"
reject setup.sql "Expected four distinct"
sql -c "insert into auth.users(id,email,email_confirmed_at)
 select gen_random_uuid(),value,now() from jsonb_array_elements_text(('$(cat run.json)'::jsonb)->'emails')"
sql -c "insert into supabase_migrations.schema_migrations values ('unexpected','extra')"
reject setup.sql "Expected exactly the six"
sql -c "delete from supabase_migrations.schema_migrations where version='unexpected'"
sql -f setup.sql
[[ $(sql -c "select count(*) from institute_memberships where status='active'") == 3 ]]
sed 's/MFD-/WRONG-/g' retire.sql > wrong.sql
reject wrong.sql "Fixture ownership mismatch"
sql -f retire.sql
[[ $(sql -c "select count(*) from institute_memberships where status='suspended'") == 4 ]]
[[ $(sql -c 'select count(*) from profiles') == 4 ]]
echo "PASS release cutoff, ledger, setup guards and fixture retirement"
