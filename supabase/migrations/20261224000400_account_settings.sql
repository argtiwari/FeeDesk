-- Existing rows remain valid. An applicant's personal contact is not an official address.
alter table public.profiles add column mobile text check (mobile ~ '^[6-9][0-9]{9}$');
alter table public.institutes
  add column institute_type text check (institute_type in ('School','Coaching Centre','Sports Academy','Training Institute','Other')),
  add column official_phone text check (official_phone ~ '^[6-9][0-9]{9}$'),
  add column official_email text check (length(official_email)<=254 and official_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  add column address text check (length(address)<=400),
  add column region text check (length(region)<=70),
  add column city text check (length(city)<=100),
  add column pin text check (pin ~ '^[1-9][0-9]{5}$'),
  add column signatory_name text check (length(signatory_name)<=100),
  add column designation text check (length(designation)<=100);

update public.profiles p set mobile=a.mobile from public.institute_applications a
  where a.user_id=p.id and a.approved_at is not null;
update public.institutes i set institute_type=a.institute_type,region=a.region,city=a.city
  from public.institute_applications a where a.institute_id=i.id and a.approved_at is not null;

create function fee_private.seed_settings() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.profiles set mobile=new.mobile where id=new.user_id;
  update public.institutes set institute_type=new.institute_type,region=new.region,city=new.city
    where id=new.institute_id;
  return new;
end $$;
revoke all on function fee_private.seed_settings() from public,anon,authenticated,service_role;
create trigger seed_settings after update of approved_at on public.institute_applications
  for each row when (old.approved_at is null and new.approved_at is not null)
  execute function fee_private.seed_settings();

grant update(display_name,mobile) on public.profiles to authenticated;
create policy edit_self on public.profiles for update to authenticated
  using (id=(select auth.uid()))
  with check (id=(select auth.uid()) and length(display_name)<=100);
-- The existing institute history trigger records actor, institute, operation and timestamp.
grant update(name,institute_type,official_phone,official_email,address,region,city,pin,signatory_name,designation)
  on public.institutes to authenticated;
create policy settings_admin on public.institutes for update to authenticated
  using (fee_private.member(id,true) and fee_private.current_term(id))
  with check (fee_private.member(id,true) and fee_private.current_term(id) and length(name)<=150);

-- Return aggregates without exposing the roster to accountants.
create function public.plan_usage(tenant uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('plan',s.plan_code,'interval',s.billing_interval,'expires',s.expires_at,
    'status',case when s.status='active' and s.expires_at<=now() then 'expired'
                  when s.status='active' and s.starts_at>now() then 'scheduled' else s.status end,
    'students',(select count(*) from public.students where institute_id=tenant and active),
    'admins',(select count(*) from public.institute_memberships where institute_id=tenant and status='active' and role='admin'),
    'accountants',(select count(*) from public.institute_memberships where institute_id=tenant and status='active' and role='accountant'),
    'student_limit',p.student_limit,'admin_limit',p.admin_limit,'accountant_limit',p.accountant_limit)
  from public.institute_subscriptions s join public.subscription_plans p on p.code=s.plan_code
  where s.institute_id=tenant and fee_private.member(tenant)
$$;
revoke all on function public.plan_usage(uuid) from public,anon,authenticated,service_role;
grant execute on function public.plan_usage(uuid) to authenticated;

-- Only the validating Edge Function writes. The browser has no write policy.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values ('institute-logos','institute-logos',false,2097152,array['image/png']);
create policy own_institute_logo on storage.objects for select to authenticated
  using (bucket_id='institute-logos' and exists (
    select from public.institute_memberships m where m.user_id=(select auth.uid())
      and m.status='active' and name=m.institute_id::text||'/logo.png'));

-- Called with the caller's JWT before any privileged Storage operation.
create function public.logo_admin_id(tenant uuid) returns uuid
language sql stable security invoker set search_path='' as $$
  select auth.uid() where fee_private.member(tenant,true) and fee_private.current_term(tenant)
$$;
revoke all on function public.logo_admin_id(uuid) from public,anon,authenticated,service_role;
grant execute on function public.logo_admin_id(uuid) to authenticated;

-- Only the Edge Function records successful Storage calls, never image data.
create function public.record_logo_change(tenant uuid,actor uuid,uploaded boolean) returns void
language sql security definer set search_path='' as $$
  insert into public.audit_logs(institute_id,actor_id,entity,record_id,operation)
  values(tenant,actor,'institute_logo',tenant,case when uploaded then 'UPSERT' else 'REMOVE' end)
$$;
revoke all on function public.record_logo_change(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.record_logo_change(uuid,uuid,boolean) to service_role;
