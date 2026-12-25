reset role;
insert into storage.objects values
 ('institute-logos','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/logo.png'),
 ('institute-logos','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/logo.png'),
 ('institute-logos','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/signature.png');
set role anon;
select pg_temp.expect(not exists(select from storage.objects),'anonymous logo denied');
select pg_temp.reject('select plan_usage(null)','42501','anon usage denied');
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
update profiles set display_name='Admin A',mobile='9123456789';
select pg_temp.expect((select display_name='Admin A' and mobile='9123456789' from profiles),'update self');
select pg_temp.reject($q$update profiles set mobile='123'$q$,'23514','invalid phone');
select pg_temp.reject('update profiles set id=gen_random_uuid()','42501','immutable profile id');
with changed as (update profiles set display_name='Wrong' where id<>auth.uid() returning id)
  select pg_temp.expect(count(*)=0,'profile isolation') from changed;
with changed as (update institutes set city='Jamui',pin='811307' returning id)
  select pg_temp.expect(count(*)=1,'only own institute updated') from changed;
select pg_temp.expect(exists(select from audit_logs where entity='institutes' and operation='UPDATE' and actor_id=auth.uid()),'institute audit');
select pg_temp.expect((select count(*)=1 from storage.objects),'only own logo');
select pg_temp.expect(logo_admin_id('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')=auth.uid() and logo_admin_id('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') is null,'admin logo scope');
select pg_temp.reject($q$insert into storage.objects values ('institute-logos','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/logo.png')$q$,'42501','no unvalidated upload');
select pg_temp.expect(plan_usage('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') is null,'no cross-tenant usage');
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
with changed as (update institutes set city='Wrong' returning id)
  select pg_temp.expect(count(*)=0,'accountant read only') from changed;
select pg_temp.expect(logo_admin_id('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') is null and (select count(*)=1 from storage.objects),'accountant logo read only');
select pg_temp.expect(plan_usage('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') @> '{"plan":"starter","students":2,"admins":1,"accountants":1,"student_limit":250}'::jsonb,'accurate usage without roster access');
select pg_temp.reject('select record_logo_change(null,null,true)','42501','cannot forge logo audit');
reset role;
set role service_role;
select record_logo_change('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','00000000-0000-0000-0000-000000000001',true);
reset role;
select pg_temp.expect(exists(select from audit_logs where entity='institute_logo' and operation='UPSERT'),'logo write audited');
set role authenticated;
