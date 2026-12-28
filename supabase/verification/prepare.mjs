// Offline only. No passwords, API keys or tokens in this directory.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [stage, live] = process.argv.slice(2);
if (
  ![stage, live].every((r) => /^[a-z0-9]{20}$/.test(r ?? "")) ||
  stage === live
)
  throw Error(
    "Supply two different project references in order, staging then production.",
  );
const run = randomUUID();
const dir = resolve("mfd-" + run);
mkdirSync(dir, { mode: 0o700 });
const save = (file, content) =>
  writeFileSync(resolve(dir, file), content, { flag: "wx" });
const [a, b] = [randomUUID(), randomUUID()];
const emails = ["admina", "account", "adminb", "suspended"].map(
  (label) => `mfd-${run}-${label}@example.com`,
);
save("run.json", JSON.stringify({ stage, live, run, a, b, emails }, null, 2));
const names = emails.map((e) => `'${e}'`).join(",");
const header = `-- Only in approved disposable staging project ${stage}. Run as one block.
begin;
do $fixture$
declare
  a constant uuid := '${a}';
  b constant uuid := '${b}';
  users uuid[];
begin
  select array_agg(id order by array_position(array[${names}],email::text))
  into users from auth.users where email in (${names})
    and email_confirmed_at is not null and deleted_at is null;
  if cardinality(users) is distinct from 4 or
    (select count(distinct email) from auth.users where email in (${names})) <> 4 then
    raise exception 'Expected four distinct confirmed staging accounts';
  end if;`;
const footer = `end
$fixture$;
commit;
`;
const tag = "MFD-" + run;
save(
  "setup.sql",
  `${header}
  if to_regclass('public.student_enrollment_events') is not null then
    raise exception 'This direct-write rehearsal requires 00500. Stop before creating fixtures on 00600.';
  end if;
  insert into public.institutes(id,name) values (a,'${tag}-A'),(b,'${tag}-B');
  insert into public.institute_subscriptions(institute_id,plan_code,billing_interval,expires_at)
    values (a,'starter','monthly',now()+interval '1 month'),(b,'free','free',null);
  insert into public.profiles(id,display_name)
    select u,'${tag}' from unnest(users) u;
  insert into public.institute_memberships(institute_id,user_id,role,status) values
    (a,users[1],'admin','active'), (a,users[2],'accountant','active'),
    (b,users[3],'admin','active'), (a,users[4],'accountant','suspended');
${footer}`,
);
save(
  "cleanup.sql",
  `${header}
  if (select count(*) from public.institutes where
    (id=a and name='${tag}-A') or (id=b and name='${tag}-B')) <> 2
    or (select count(*) from public.profiles where id=any(users) and display_name='${tag}') <> 4
    or exists (select from public.institute_memberships
      where (institute_id in (a,b)) <> (user_id=any(users)))
    or exists (select from public.students where institute_id in (a,b) and name <> '${tag}')
    or exists (select from public.batches where institute_id in (a,b) and name <> '${tag}')
    or exists (select from public.classes where institute_id in (a,b) and name <> '${tag}')
    or exists (select from public.academic_sessions where institute_id in (a,b) and name <> '${tag}')
    or exists (select from public.audit_logs where institute_id in (a,b)
      and actor_id is not null and not (actor_id=any(users))) then
    raise exception 'Fixture ownership mismatch. Stop and review.';
  end if;
  delete from public.students where institute_id in (a,b);
  delete from public.batches where institute_id in (a,b);
  delete from public.classes where institute_id in (a,b);
  delete from public.academic_sessions where institute_id in (a,b);
  delete from public.institute_memberships where institute_id in (a,b);
  delete from fee_private.student_numbers where institute_id in (a,b);
  delete from public.institute_subscriptions where institute_id in (a,b);
  delete from public.audit_logs where institute_id in (a,b);
  delete from public.institutes where id in (a,b);
  delete from public.profiles where id=any(users);
${footer}`,
);
console.log(dir);
