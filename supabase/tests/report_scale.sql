-- Separate, rollback-only ledger fixtures. All write-side and receipt constraints
-- are exercised separately via the payment RPCs in payments.sql and reports.sql.
savepoint scale_reports;
set local request.jwt.claim.sub='f0000000-0000-0000-0000-000000000099';
create temp table report_sizes(t uuid default gen_random_uuid(), n int, plan text);
insert into report_sizes(n,plan) values (49,'free'),(250,'starter'),(750,'growth'),(1050,'test_scale');
grant select on report_sizes to authenticated;
do $$
declare
  r record;
  sess uuid;
  cls uuid;
  batch uuid;
begin
  for r in select * from report_sizes loop
    insert into institutes(id,name) values(r.t,'Report Scale '||r.n);
    insert into institute_subscriptions(institute_id,plan_code,billing_interval,expires_at)
      values(r.t,r.plan,case when r.n=49 then 'free' else 'monthly' end,
        case when r.n<>49 then now()+interval '1 year' end);
    insert into institute_memberships(institute_id,user_id,role,status) values(r.t,auth.uid(),'admin','active');
    perform fee_private.ensure_default_fee_categories(r.t);
    sess:=(create_session(r.t,'Ongoing','ongoing')).id;
    cls:=(create_class(r.t,sess,'Report class',null,100000,true,'Main')).id;
    select id into strict batch from batches where institute_id=r.t;
    insert into students(institute_id,student_id,name,guardian_name,mobile,batch_id,admitted_on,active)
      select r.t,'R-'||g,'Pupil '||g,'Guardian '||g,'98'||lpad(g::text,8,'0'),batch,date '2025-01-01',true
      from generate_series(1,r.n) g;
    insert into fee_charges(institute_id,student_id,session_id,class_id,batch_id,category_code,
      charge_kind,period_month,description,due_date,original_paise,paid_principal_paise,fee_source)
    select r.t,s.id,sess,cls,batch,'tuition','recurring_tuition',to_char(d,'YYYY-MM'),
      'Monthly tuition',d::date,100000,70001,'class_default'
    from students s cross join generate_series(date '2026-04-01',date '2026-06-01',interval '1 month') d
    where s.institute_id=r.t;
    insert into payments(institute_id,receipt_no,financial_year,student_id,paid_on,paid_at,
      total_received_paise,allocation_mode,collected_by,collector_name)
    select r.t,'RCP-2026-27-'||lpad(row_number() over(order by due_date,id)::text,5,'0'),
      '2026-27',student_id,due_date,due_date::timestamptz,70001,'oldest_first',auth.uid(),'Test admin'
    from fee_charges where institute_id=r.t;
    insert into payment_splits(institute_id,payment_id,method,amount_paise)
      select r.t,id,'UPI',70001 from payments where institute_id=r.t;
    insert into payment_allocations(institute_id,payment_id,charge_id,student_id,period_month,
      category_code,description,principal_paise)
    select r.t,p.id,c.id,c.student_id,c.period_month,c.category_code,c.description,70001
    from payments p join fee_charges c using(institute_id,student_id)
    where p.institute_id=r.t and p.paid_on=c.due_date;
  end loop;
end $$;
analyze public.fee_charges;
analyze public.students;
analyze public.payments;
analyze public.payment_allocations;
analyze public.payment_splits;
set local role authenticated;
do $$
declare
  r record; d date := '2026-06-30'; page jsonb; cur jsonb; ids uuid[]; x jsonb;
  dash jsonb; rpt jsonb; start_at timestamptz; history_ms numeric; dash_ms numeric;
begin
  for r in select * from report_sizes order by n loop
    start_at:=clock_timestamp();
    dash:=get_financial_dashboard(r.t,'2026-06',d);
    dash_ms:=extract(epoch from clock_timestamp()-start_at)*1000;
    assert (dash->>'pending_student_count')::int=r.n and (dash->>'current_outstanding_paise')::bigint=r.n*3*29999;
    assert (dash->>'month_net_collection_paise')::bigint=r.n*70001 and (dash->>'is_balanced')::boolean;
    start_at:=clock_timestamp();
    rpt:=get_collection_report(r.t,'2026-04-01','2027-03-31','month');
    history_ms:=extract(epoch from clock_timestamp()-start_at)*1000;
    assert (rpt->>'net_collection_paise')::bigint=r.n*3*70001 and jsonb_array_length(rpt->'rows')=3;
    cur:=null; ids:='{}'; start_at:=clock_timestamp();
    loop
      page:=get_pending_fees_directory(r.t,d,p_sort=>'oldest_overdue',p_limit=>5000,
        p_after_sort_value=>(cur->>'sort_value')::bigint,p_after_student_id=>(cur->>'student_id')::uuid);
      assert (page#>>'{totals,current_outstanding_paise}')::bigint=r.n*3*29999;
      assert jsonb_array_length(page->'items') between 1 and 100;
      for x in select * from jsonb_array_elements(page->'items') loop
        assert cardinality(ids)=0 or ids[cardinality(ids)]>(x->>'student_id')::uuid;
        ids:=array_append(ids,(x->>'student_id')::uuid);
      end loop;
      exit when not (page->>'has_more')::boolean;
      cur:=page->'next_cursor';
      assert cardinality(ids)<r.n;
    end loop;
    assert cardinality(ids)=r.n;
    raise notice 'PASS scale % students, % events, dashboard % ms, FY % ms, directory all pages % ms',
      r.n,r.n*3,dash_ms,history_ms,extract(epoch from clock_timestamp()-start_at)*1000;
  end loop;
end $$;
reset role;
rollback to scale_reports;
