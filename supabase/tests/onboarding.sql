insert into auth.users(id,email,raw_user_meta_data)
select lpad(n::text,32,'0')::uuid,n||'@example.com',
'{"application":{"full_name":"Test Admin","mobile":"9876543210","institute_name":"Test School","institute_type":"School","region":"Bihar","city":"Jamui","student_count":"751+","role":"admin","approved_at":"now"}}'
from generate_series(8,9) n;
select pg_temp.expect(not exists(select from institute_applications),'unverified excluded');
update auth.users set email_confirmed_at = now() where email is not null;
set role anon;
select pg_temp.reject('select user_id from institute_applications','42501','anon denied');
reset role;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000008';
select pg_temp.expect((select count(user_id)=1 and bool_and(user_id=auth.uid() and approved_at is null)
  from institute_applications),'own pending application only');
select pg_temp.expect(not exists(select from institutes) and not exists(select from institute_memberships),'no pending access');
select pg_temp.reject('update institute_applications set approved_at=now()','42501','cannot approve directly');
select pg_temp.reject('select fee_private.approve_application(auth.uid(),''8@example.com'')','42501','cannot self approve');
reset role;
select pg_temp.reject($q$select fee_private.approve_application(lpad('8',32,'0')::uuid,'9@example.com')$q$,'P0001','wrong reviewed email');
update auth.users set email_confirmed_at=null where email='9@example.com';
select pg_temp.reject($q$select fee_private.approve_application(lpad('9',32,'0')::uuid,'9@example.com')$q$,'P0001','recheck verification');
