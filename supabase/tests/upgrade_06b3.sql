\ir assertions.sql

select pg_temp.expect(
  (select student_limit = 49 from public.subscription_plans where code = 'free')
  and (select student_limit = 250 from public.subscription_plans where code = 'starter')
  and (select student_limit = 750 from public.subscription_plans where code = 'growth')
  and to_regproc('public.get_financial_dashboard') is not null
  and to_regproc('public.get_pending_fees_directory') is not null,
  'Phase 06B.3 read RPCs created and plan limits preserved'
);

do $$
declare
  v_inst uuid;
  v_dash jsonb;
begin
  select institute_id into v_inst from public.institute_memberships
    where user_id = 'e0000000-0000-0000-0000-000000000002' limit 1;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', 'e0000000-0000-0000-0000-000000000002', true);
  v_dash := public.get_financial_dashboard(v_inst);
  assert (v_dash->>'today_gross_collection_paise')::bigint = 10001;
  perform pg_temp.expect(
    (v_dash->>'is_balanced')::boolean = true,
    'post-upgrade dashboard executes cleanly for accountant'
  );
  reset role;
end $$;
