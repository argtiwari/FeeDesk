-- An application precedes the tenant. Only Auth confirmation can enqueue it.
create table public.institute_applications (
  user_id uuid primary key references auth.users(id),
  verified_email text not null,
  full_name text not null check (length(btrim(full_name)) between 2 and 100),
  mobile text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  institute_name text not null check (length(btrim(institute_name)) between 2 and 150),
  institute_type text not null check (institute_type in ('School','Coaching Centre','Sports Academy','Training Institute','Other')),
  region text not null check (length(region) between 2 and 70),
  city text not null check (length(city) between 1 and 100),
  student_count text not null check (student_count in ('1–49','50–250','251–750','751+')),
  submitted_at timestamptz not null default now(),
  institute_id uuid unique references public.institutes,
  approved_at timestamptz,
  approved_by text,
  check ((institute_id is null) = (approved_at is null) and
         (approved_by is null) = (approved_at is null))
);
alter table public.institute_applications enable row level security;
revoke all on public.institute_applications from public, anon, authenticated, service_role;
grant select (user_id,institute_name,approved_at) on public.institute_applications to authenticated;
create policy own_application on public.institute_applications for select to authenticated
  using (user_id = (select auth.uid()));

create function fee_private.enqueue_application() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  details jsonb := new.raw_user_meta_data -> 'application';
begin
  if new.email_confirmed_at is null or new.email is null or details is null
     or (tg_op = 'UPDATE' and old.email_confirmed_at is not null)
     or exists (select from public.profiles where id = new.id)
  then return new; end if;

  -- Only descriptive fields. No identifiers or entitlements from metadata.
  insert into public.institute_applications
    (user_id,verified_email,full_name,mobile,institute_name,institute_type,region,city,student_count)
  values (new.id,new.email,btrim(details->>'full_name'),details->>'mobile',
    btrim(details->>'institute_name'),details->>'institute_type',btrim(details->>'region'),
    btrim(details->>'city'),details->>'student_count')
  on conflict (user_id) do nothing;
  return new;
end $$;
revoke all on function fee_private.enqueue_application() from public, anon, authenticated, service_role;
create trigger enqueue_application after insert or update of email_confirmed_at on auth.users
  for each row execute function fee_private.enqueue_application();

-- SQL editor only. Runs with the caller's own privileges.
create function fee_private.approve_application(applicant uuid, reviewed_email text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  application public.institute_applications;
  tenant uuid;
begin
  select * into strict application from public.institute_applications
    where user_id = applicant for update;
  if application.verified_email is distinct from reviewed_email then
    raise exception 'Review the verified address';
  end if;
  if application.institute_id is not null then return application.institute_id; end if;
  perform 1 from auth.users where id = applicant and email = reviewed_email
    and email_confirmed_at is not null and deleted_at is null
    and (banned_until is null or banned_until <= now()) for share;
  if not found then raise exception 'Verified identity required'; end if;

  -- An already provisioned profile is a conflict, never an implicit upgrade.
  insert into public.profiles(id,display_name) values (applicant,application.full_name);
  insert into public.institutes(name) values (application.institute_name) returning id into tenant;
  insert into public.institute_subscriptions(institute_id,plan_code) values (tenant,'free');
  insert into public.institute_memberships(institute_id,user_id,role,status)
    values (tenant,applicant,'admin','active');
  update public.institute_applications set institute_id = tenant, approved_at = now(),
    approved_by = current_user where user_id = applicant;
  insert into public.audit_logs(institute_id,entity,record_id,operation,previous_state,new_state)
    values (tenant,'institute_applications',applicant,'APPROVE','pending','approved');
  return tenant;
end $$;
revoke all on function fee_private.approve_application(uuid,text) from public, anon, authenticated, service_role;
grant execute on function fee_private.approve_application(uuid,text) to postgres;
