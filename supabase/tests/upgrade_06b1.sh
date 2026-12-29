# Sourced from run.sh right before applying 20261229000700_fee_generation_foundation.sql.
# Verifies read-only preflight succeeds and legacy counts survive migration + rollback test.
pre_06b1_stu=$(sql -c "select count(*) from public.students;")
pre_06b1_cls=$(sql -c "select count(*) from public.classes;")
pre_06b1_bat=$(sql -c "select count(*) from public.batches;")
pre_06b1_evt=$(sql -c "select count(*) from public.student_enrollment_events;")
sql -f verification/preflight_06b1.sql >/dev/null
# Transactional rollback test: apply inside begin..rollback and confirm tables are absent afterward.
printf 'begin;\n\\i %s\nrollback;\n' "$migration_06b1" | psql -X -q -v ON_ERROR_STOP=1 >/dev/null
[[ $(sql -c "select to_regclass('public.fee_charges') is null") == t ]]
echo "PASS 06B.1 preflight & rollback (students=$pre_06b1_stu classes=$pre_06b1_cls batches=$pre_06b1_bat events=$pre_06b1_evt)"
