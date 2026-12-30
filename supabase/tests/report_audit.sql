-- Independent oracles. Base amounts come from raw events, never another report.
set local timezone='UTC';
do $$
declare
  t uuid := 'd4444444-4444-4444-4444-444444444444';
  lo date; hi date; gross bigint; rev bigint; rfd bigint; net bigint;
  rpt jsonb; rec jsonb; dash jsonb; grp text; summed bigint;
  s uuid; stmt jsonb;
begin
  perform set_config('request.jwt.claim.sub','d0000000-0000-0000-0000-000000000041',true);
  for lo,hi in select * from (values
    (date '2026-01-01',date '2026-12-31'),('2025-04-01','2026-03-31'),
    ('2026-04-01','2027-03-31'),('2026-02-01','2026-02-28'),
    ('2026-02-15','2026-02-15'),('2026-02-05','2026-02-05'),
    ('2026-04-01','2026-04-01')) periods loop
    select coalesce(sum(total_received_paise),0) into gross from payments
      where institute_id=t and paid_on between lo and hi;
    select coalesce(sum(total_received_paise),0) into rev from payments
      where institute_id=t and (reversed_at at time zone 'Asia/Kolkata')::date between lo and hi;
    select coalesce(sum(amount_paise),0) into rfd from payment_refunds
      where institute_id=t and refunded_on between lo and hi;
    net := gross-rev-rfd;
    rec := get_financial_reconciliation(t,lo,hi);
    assert (rec->>'event_gross_paise')::bigint=gross and (rec->>'effective_net_collection_paise')::bigint=net;
    if lo=hi then
      dash := get_financial_dashboard(t,null,lo);
      assert (dash->>'today_net_collection_paise')::bigint=net;
    end if;
    foreach grp in array array['day','month','method','accountant','class','batch'] loop
      rpt := get_collection_report(t,lo,hi,grp);
      assert (rpt->>'gross_collection_paise')::bigint=gross and (rpt->>'reversals_paise')::bigint=rev
        and (rpt->>'refunds_paise')::bigint=rfd and (rpt->>'net_collection_paise')::bigint=net;
      select coalesce(sum(coalesce(x->>'net_paise',x->>'net_collection_paise',x->>'allocated_total_paise')::bigint),0)
        into summed from jsonb_array_elements(rpt->'rows') x;
      if grp in ('class','batch') then
        summed := summed + (rpt->>'unallocated_credit_added_paise')::bigint
          - (rpt->>'credit_used_offset_paise')::bigint - (rpt->>'credit_refunds_paise')::bigint;
      end if;
      assert summed=net, format('%s reconciliation %s to %s',grp,lo,hi);
    end loop;
    raise notice 'PASS raw events %..% gross % reversed % refunded % net %',lo,hi,gross,rev,rfd,net;
  end loop;
  select id into strict s from students where institute_id=t and name='CreditOnly Student';
  stmt := get_student_statement_report(t,s,'2026-01-01','2026-02-28');
  assert (select count(*)=2 and sum((x->>'memo_paise')::bigint)=0 and
    sum((x->>'debit_paise')::bigint+(x->>'credit_paise')::bigint)=0
    from jsonb_array_elements(stmt->'rows') x where x->>'kind' like 'credit_applied%');
end $$;

-- Validate all nine endpoints under each database role, including effective grants.
do $$
declare
  t uuid := 'd1111111-1111-1111-1111-111111111111';
  s uuid := (select id from students where institute_id=t and name='Settled Kid');
  cmd text; who text; n integer;
begin
  select count(*) into n from pg_proc where pronamespace='public'::regnamespace
    and proname in ('get_financial_dashboard','get_pending_fees_directory','get_collection_report',
    'get_student_statement_report','get_outstanding_overdue_report','get_concessions_report',
    'get_refunds_reversals_report','get_advance_credit_report','get_pending_reminders_batch')
    and prosecdef and provolatile='s' and 'search_path=""'=any(proconfig)
    and has_function_privilege('authenticated',oid,'execute')
    and not has_function_privilege('anon',oid,'execute')
    and not has_function_privilege('service_role',oid,'execute');
  assert n=9;
  foreach who in array array['anon','d0000000-0000-0000-0000-000000000003','d0000000-0000-0000-0000-000000000004',
      'd0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000005'] loop
    perform set_config('role',case when who='anon' then 'anon' else 'authenticated' end,true);
    perform set_config('request.jwt.claim.sub',case when who='anon' then '' else who end,true);
    if right(who,1)='5' then t:='d3333333-3333-3333-3333-333333333333'; end if;
    foreach cmd in array array['get_financial_dashboard($1)','get_pending_fees_directory($1)',
      'get_student_statement_report($1,$2,current_date,current_date,false)',
      'get_collection_report($1,current_date,current_date)','get_outstanding_overdue_report($1)',
      'get_concessions_report($1)','get_refunds_reversals_report($1,current_date,current_date)',
      'get_advance_credit_report($1)','get_pending_reminders_batch($1)'] loop
      begin
        execute 'select public.'||cmd using t,s;
        assert right(who,1) in ('2','5'),cmd;
      exception when insufficient_privilege then assert right(who,1) not in ('2','5'),cmd;
        when no_data_found then assert right(who,1)='5' and cmd like 'get_student_statement_report%';
      end;
    end loop;
    reset role;
  end loop;
end $$;

set local role authenticated;
set local request.jwt.claim.sub='d0000000-0000-0000-0000-000000000002';
do $$
declare
  t uuid := 'd1111111-1111-1111-1111-111111111111';
  s uuid := (select id from students where institute_id=t and name='Settled Kid');
  d date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
  a jsonb; b jsonb; row_data jsonb;
begin
  a:=get_student_statement_report(t,s,d-100,d+130,false);
  assert a->>'redacted'='true' and a::text not like '%Secret%' and a::text not like '%wrong_amount%';
  a:=get_refunds_reversals_report(t,d,d,1);
  b:=get_refunds_reversals_report(t,d,d,1,a->'next_cursor');
  assert a->>'has_more'='true' and b->>'has_more'='false' and a->>'total_refunds_paise'=b->>'total_refunds_paise';
  assert jsonb_array_length((a->'refunds')||(b->'refunds'))=1 and jsonb_array_length((a->'reversals')||(b->'reversals'))=1;
  assert (a||jsonb_build_object('other',b))::text not like '%wrong_amount%';
  a:=get_concessions_report(t,d,d,d,1);
  b:=get_concessions_report(t,d,d,d,1,a->'next_cursor');
  assert a->>'has_more'='true' and b->>'has_more'='false' and a->>'combined_concessions_paise'=b->>'combined_concessions_paise';
  assert jsonb_array_length((a->'waivers')||(b->'waivers'))=1 and jsonb_array_length((a->'late_fee_waivers')||(b->'late_fee_waivers'))=1;
  assert a::text not like '%Secret%' and b::text not like '%Secret%';
  assert get_pending_fees_directory(t,p_search=>'Unknown985')#>>'{totals,student_count}'='0';
  assert get_pending_fees_directory(t,p_search=>'+91 9850000003')#>>'{totals,student_count}'='1';
  begin perform get_pending_fees_directory(t,p_after_student_id=>s); raise exception 'Incomplete cursor';
    exception when invalid_parameter_value then null; end;
  for row_data in select * from jsonb_array_elements(get_pending_reminders_batch(t,d)->'items') loop
    a:=get_student_account_summary(t,(row_data->>'student_id')::uuid,d);
    assert row_data->>'requires_review'='true' and row_data->>'disclaimer'='Opening WhatsApp does not confirm delivery.';
    assert row_data->>'payable_now_paise'=a->>'total_payable_now_paise'
      and (row_data->>'current_outstanding_paise')::bigint=(row_data->>'current_due_paise')::bigint+(row_data->>'overdue_paise')::bigint;
  end loop;
end $$;
reset role;
set local timezone='Asia/Kolkata';

-- Audited 00800 fixtures include split and mixed tenders, repeated partial refunds
-- and a historical policy change. Recheck the independent reporting projections.
set local role authenticated;
set local request.jwt.claim.sub='c0000000-0000-0000-0000-000000000041';
do $$
declare
  t uuid := 'c4444444-4444-4444-4444-444444444444';
  s record; page jsonb; stmt jsonb; paid bigint; claw bigint; n int:=0;
begin
  select sum(amount_paise),sum(advance_discount_clawback_paise) into paid,claw
    from payment_refunds where institute_id=t;
  assert paid=315000 and claw=20000;
  page:=get_refunds_reversals_report(t,'2000-01-01','2199-12-31');
  assert (page->>'advance_discount_clawback_paise')::bigint=claw and (page->>'total_refunds_paise')::bigint=paid;
  assert get_concessions_report(t)->>'advance_discounts_paise'='0';
  for s in select id,name from students where institute_id=t loop
    stmt:=get_student_statement_report(t,s.id,'2000-01-01','2199-12-31');
    assert stmt->>'closing_balance_paise'=stmt->>'net_ledger_balance_paise',s.name;
    assert stmt::text not ilike '%confidential%' and stmt::text not like '%wrong_amount%';
    if s.name='Mix Student' then
      assert (select sum((a->>'principal_paise')::bigint)=150000
        from jsonb_array_elements(stmt->'rows') x cross join lateral jsonb_array_elements(x->'allocations') a);
    end if;
  end loop;
  page:=get_advance_credit_report(t,current_date,1);
  loop
    n:=n+jsonb_array_length(page->'items');
    exit when not (page->>'has_more')::boolean;
    assert n<(page#>>'{totals,student_count}')::int;
    page:=get_advance_credit_report(t,current_date,1,(page->>'next_after_student_id')::uuid);
  end loop;
  assert n=(page#>>'{totals,student_count}')::int and n>0;
end $$;
reset role;

-- A legacy digit string can satisfy the old mobile constraint but is not an Indian mobile.
savepoint contact_test;
update students set mobile='1234567890'
  where institute_id='d1111111-1111-1111-1111-111111111111' and name='Transfer Kid';
set local role authenticated;
set local request.jwt.claim.sub='d0000000-0000-0000-0000-000000000001';
do $$
declare
  t uuid:='d1111111-1111-1111-1111-111111111111';
  b uuid:=(select batch_id from students where institute_id=t limit 1);
begin
  perform admit_student(t,'no-ledger-student',b,'No Ledger Yet','Test Parent','9876789654');
  assert get_pending_fees_directory(t,p_search=>'No Ledger Yet',p_dues_filter=>'all_with_ledger')#>>'{totals,student_count}'='0';
  assert get_pending_reminders_batch(t)::text not like '%Transfer Kid%';
end $$;
rollback to contact_test;
