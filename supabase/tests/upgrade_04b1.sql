\ir assertions.sql

-- Every legacy student received exactly one baseline event with NULL effective_date and NULL actor_id.
select pg_temp.expect(
  (select count(*) from public.students) > 0
  and (select count(*) from public.students)
    = (select count(*) from public.student_enrollment_events where event_type = 'baseline')
  and not exists (
    select 1 from public.student_enrollment_events
    where event_type = 'baseline'
      and (effective_date is not null or actor_id is not null or from_batch_id is not null)
  ),
  'legacy students receive honest baseline events without fabricated dates'
);

-- Baseline to_batch_id matches each student's preserved batch_id.
select pg_temp.expect(
  not exists (
    select 1 from public.students s
    left join public.student_enrollment_events e
      on e.institute_id = s.institute_id
     and e.student_id = s.id
     and e.event_type = 'baseline'
    where e.id is null or e.to_batch_id <> s.batch_id
  ),
  'baseline event batch_id matches preserved student batch_id'
);

-- Legacy direct authenticated writes revoked after upgrade.
select pg_temp.expect(
  not has_any_column_privilege('authenticated', 'public.students'::regclass, 'INSERT, UPDATE'),
  'direct authenticated writes on students revoked after 04B.1 upgrade'
);
