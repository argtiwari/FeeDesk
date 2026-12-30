-- Rehearse 00900 against an actual posted receipt, not empty payment tables.
set local role authenticated;
set local request.jwt.claim.sub = 'e0000000-0000-0000-0000-000000000001';
do $$
declare
  t uuid := (select institute_id from public.institute_memberships where user_id=auth.uid() limit 1);
  ym text := to_char(statement_timestamp() at time zone 'Asia/Kolkata','YYYY-MM');
  s uuid;
  splits jsonb := '[{"method":"Cash","amount_paise":10001}]';
  preview jsonb;
begin
  perform public.execute_monthly_fee_generation(t,'report-seed-month',ym,'institute',null,
    public.preview_monthly_fee_generation(t,ym,'institute',null,null,50)->>'preview_hash','manual',true);
  select student_id into strict s from public.fee_charges where institute_id=t and original_paise>0 order by id limit 1;
  preview := public.preview_payment_collection(t,s,splits,'oldest_first',null,false,true);
  perform public.collect_payment(t,'report-seed-payment',s,splits,'oldest_first',null,false,true,
    preview->>'preview_hash',true,true);
end $$;
