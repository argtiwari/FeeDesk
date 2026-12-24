alter table public.students add constraint student_tenant_key unique (institute_id, id);

-- Serialize automatic and imported codes together. Don't advance to an arbitrary
-- imported suffix. The existing case-insensitive index includes inactive rows.
create table fee_private.student_numbers (
  institute_id uuid primary key references public.institutes,
  last_number bigint not null default 0
);
alter table fee_private.student_numbers enable row level security;
revoke all on fee_private.student_numbers from public, anon, authenticated, service_role;

create function fee_private.assign_student_id() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n bigint;
begin
  -- BEFORE triggers run before RLS. Leave unauthorized rows to the policy.
  if current_setting('role') = 'authenticated' and not fee_private.member(new.institute_id) then
    return new;
  end if;
  insert into fee_private.student_numbers (institute_id) values (new.institute_id)
    on conflict (institute_id) do nothing;
  select last_number into strict n from fee_private.student_numbers
    where institute_id = new.institute_id for update;

  if new.student_id is null then
    loop
      n := n + 1;
      new.student_id := 'STU-' || lpad(n::text, greatest(4, length(n::text)), '0');
      exit when not exists (
        select from public.students where institute_id = new.institute_id
          and lower(student_id) = lower(new.student_id)
      );
    end loop;
    update fee_private.student_numbers set last_number = n where institute_id = new.institute_id;
  end if;
  return new;
end $$;
revoke execute on function fee_private.assign_student_id() from public, anon, authenticated, service_role;
create trigger assign_student_id before insert on public.students
  for each row execute function fee_private.assign_student_id();

-- The first migration was never deployed. Do not guess contractual dates
-- if an intermediate environment already holds paid subscriptions.
do $$
begin
  if exists (select from public.institute_subscriptions where plan_code <> 'free') then
    raise exception 'Existing paid terms require a reviewed backfill before this migration';
  end if;
end $$;

alter table public.institute_subscriptions
  add column billing_interval text not null default 'free',
  add column status text not null default 'active' check (status in ('active','suspended','expired')),
  add column starts_at timestamptz not null default now() check (isfinite(starts_at)),
  add column expires_at timestamptz,
  add constraint consistent_term check (
    (plan_code = 'free' and billing_interval = 'free' and expires_at is null and status <> 'expired')
    or (plan_code <> 'free' and billing_interval in ('monthly','yearly')
      and expires_at is not null and isfinite(expires_at) and expires_at > starts_at)
  );
grant update (billing_interval, status, starts_at, expires_at)
  on public.institute_subscriptions to service_role;

-- Replace the plan-only trigger. Exclude internal capacity revisions.
drop trigger subscription_history on public.institute_subscriptions;
create function fee_private.record_term() returns trigger
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
begin
  insert into public.audit_logs
    (institute_id, actor_id, entity, record_id, operation, previous_state, new_state)
  values (new.institute_id, auth.uid(), tg_table_name, new.institute_id, tg_op,
    (to_jsonb(old) - 'quota_revision' - 'institute_id')::text,
    (to_jsonb(new) - 'quota_revision' - 'institute_id')::text);
  return new;
end $$;
revoke execute on function fee_private.record_term() from public, anon, authenticated, service_role;
create trigger subscription_history
  after insert or update of plan_code, billing_interval, status, starts_at, expires_at
  on public.institute_subscriptions for each row execute function fee_private.record_term();

-- Invoker rights retain the subscription's membership policy.
create function fee_private.current_term(tenant uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select from public.institute_subscriptions where institute_id = tenant
      and status = 'active' and starts_at <= statement_timestamp()
      and (expires_at is null or statement_timestamp() < expires_at)
  )
$$;
revoke execute on function fee_private.current_term(uuid) from public, anon, authenticated, service_role;
grant execute on function fee_private.current_term(uuid) to authenticated;

-- Existing column grants allow insert. Only admins can initially archive a row.
create policy accountant_admission on public.students for insert to authenticated
  with check (active and fee_private.member(institute_id));

do $$
declare
  t text;
begin
  foreach t in array array['academic_sessions','batches','students'] loop
    execute format('create policy current_insert on public.%I as restrictive for insert to authenticated
      with check (fee_private.current_term(institute_id))', t);
    execute format('create policy current_update on public.%I as restrictive for update to authenticated
      using (fee_private.current_term(institute_id)) with check (fee_private.current_term(institute_id))', t);
  end loop;
end $$;
