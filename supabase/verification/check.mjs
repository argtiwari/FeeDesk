// No administrative API. Keep passwords, JWTs and response bodies out of logs.
import { readFileSync } from "node:fs";
const [file, confirm, key] = process.argv.slice(2);
const { stage, live, run, a, b, emails } = JSON.parse(
  readFileSync(file, "utf8"),
);
const uuid = (x) =>
  typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    x,
  );
function check(value, label) {
  if (!value) throw Error(label);
}
check(
  stage === confirm &&
    /^[a-z0-9]{20}$/.test(stage) &&
    /^[a-z0-9]{20}$/.test(live) &&
    stage !== live &&
    /^sb_publishable_[a-zA-Z0-9_-]+$/.test(key ?? "") &&
    [run, a, b].every(uuid) &&
    a !== b &&
    emails.length === 4 &&
    ["admina", "account", "adminb", "suspended"].every(
      (k, i) => emails[i] === `mfd-${run}-${k}@example.com`,
    ),
  "Invalid fixture, target or key",
);
const name = "MFD-" + run;
async function request(path, method, body, token) {
  const r = await fetch(`https://${stage}.supabase.co/${path}`, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: {
      apikey: key,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => {
    throw Error("Unexpected API response, HTTP " + r.status);
  });
  return { status: r.status, data };
}
function client(token) {
  return async (path, method = "GET", body, expected = "rows") => {
    const { status, data } = await request(
      "rest/v1/" + path,
      method,
      body,
      token,
    );
    // PostgREST returns 200 for RPCs, including singleton composites.
    if (path.startsWith("rpc/") && status === 200 && expected === "rows") {
      check(data && typeof data === "object", "Missing RPC result");
      return Array.isArray(data) ? data : [data];
    }
    const rows =
      status === (method === "POST" ? 201 : 200) && Array.isArray(data);
    const denied =
      (status === 403 || (!token && status === 401)) && data?.code === "42501";
    const ok =
      expected === "denied"
        ? denied
        : expected === "filtered"
          ? denied || (rows && data.length === 0)
          : expected === "limit"
            ? status === 400 &&
              data?.code === "23514" &&
              data.message === "Student limit exceeded"
            : rows;
    check(
      ok,
      `${method} ${path.split("?")[0]} expected ${expected}, received HTTP ${status}`,
    );
    return data;
  };
}
async function login(email, password) {
  const { status, data } = await request(
    "auth/v1/token?grant_type=password",
    "POST",
    { email, password },
  );
  check(
    status === 200 &&
      data.user?.email === email &&
      data.user.role === "authenticated" &&
      data.access_token &&
      uuid(data.user.id),
    "Auth login failed, HTTP " + status,
  );
  const api = client(data.access_token);
  const profile = await api("profiles?select=id,display_name");
  check(
    profile.length === 1 &&
      profile[0].id === data.user.id &&
      profile[0].display_name === name,
    "Wrong fixture profile",
  );
  return { api, id: data.user.id };
}
function one(rows, label) {
  check(rows.length === 1, label);
  return rows[0];
}
async function academic(api, institute_id) {
  const args = { p_institute_id: institute_id, p_name: name };
  const session = one(
    await api("rpc/create_session", "POST", { ...args, p_kind: "ongoing" }),
    "session",
  );
  const program = one(
    await api("rpc/create_class", "POST", {
      ...args,
      p_session_id: session.id,
      p_default_batch_name: name,
    }),
    "class",
  );
  const batch = one(
    await api("batches?select=id,institute_id,class_id,session_id,is_default"),
    "batch",
  );
  check(
    uuid(session.id) &&
      session.institute_id === institute_id &&
      uuid(program.id) &&
      program.institute_id === institute_id &&
      program.session_id === session.id &&
      batch.class_id === program.id &&
      batch.session_id === session.id &&
      batch.is_default,
    "hierarchy ownership",
  );
  await api(
    "academic_sessions",
    "POST",
    { institute_id, name, kind: "ongoing" },
    "denied",
  );
  check(
    uuid(batch.id) && batch.institute_id === institute_id,
    "batch ownership",
  );
  return {
    institute_id,
    name,
    batch_id: batch.id,
    guardian_name: "Fictional guardian",
    mobile: "0000000000",
  };
}
async function admit(api, row, code) {
  const student = one(await api("students", "POST", row), "admission");
  check(
    student.student_id === code &&
      uuid(student.id) &&
      student.institute_id === row.institute_id,
    "student numbering",
  );
  return student.id;
}
const byId = (id) => "students?id=eq." + id;
async function main() {
  const password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
  check(
    /^[!-~]{16,128}$/.test(password),
    "Expected a temporary ASCII password",
  );
  const people = [];
  for (const email of emails) people.push(await login(email, password));
  check(new Set(people.map((p) => p.id)).size === 4, "Distinct users");
  const [
    { api: A, id: admin },
    { api: C, id: account },
    { api: B },
    { api: S, id: suspended },
  ] = people;
  const anon = client();
  for (const [api, id, suffix] of [
    [A, a, "A"],
    [C, a, "A"],
    [B, b, "B"],
  ]) {
    const institute = one(
      await api("institutes?select=id,name"),
      "tenant isolation",
    );
    check(
      institute.id === id && institute.name === name + "-" + suffix,
      "tenant marker",
    );
    check(
      (await api("students?select=id&limit=1")).length === 0,
      "Use fresh fixtures",
    );
    check(
      one(
        await api("institute_subscriptions?select=institute_id"),
        "subscription isolation",
      ).institute_id === id,
      "wrong subscription",
    );
  }
  console.log("PASS four Auth sessions, profile and institute isolation");
  const tables = [
    "students",
    "institutes",
    "institute_memberships",
    "institute_subscriptions",
    "academic_sessions",
    "classes",
    "batches",
    "audit_logs",
  ];
  for (const table of [...tables, "profiles", "subscription_plans"])
    await anon(table + "?limit=1", "GET", undefined, "denied");
  const ra = await academic(A, a),
    rb = await academic(B, b);
  for (const api of [C, S, B]) {
    await api(
      "rpc/create_session",
      "POST",
      { p_institute_id: a, p_name: name, p_kind: "ongoing" },
      "denied",
    );
  }
  const first = await admit(A, ra, "STU-0001");
  const other = await admit(B, rb, "STU-0001");
  const second = await admit(C, ra, "STU-0002");
  for (const table of tables)
    check(
      (await S(table + "?limit=1")).length === 0,
      "Suspended read " + table,
    );
  for (const [api, row] of [
    [S, ra],
    [anon, ra],
    [A, rb],
    [B, ra],
    [C, rb],
    [C, { ...ra, active: false }],
  ])
    await api("students", "POST", row, "denied");
  for (const [api, foreign] of [
    [A, other],
    [C, other],
    [B, first],
  ]) {
    check((await api(byId(foreign))).length === 0, "Foreign student visible");
    await api(byId(foreign), "PATCH", { active: false }, "filtered");
  }
  for (const api of [C, S]) {
    await api(
      byId(second),
      "PATCH",
      { guardian_name: "Forbidden" },
      "filtered",
    );
    await api(byId(second), "PATCH", { active: false }, "filtered");
  }
  check(
    one(
      await A(byId(first), "PATCH", { guardian_name: "Updated" }),
      "Admin edit",
    ).guardian_name === "Updated",
    "Admin update",
  );
  const saved = one(await A(byId(second)), "Recheck accountant admission");
  check(
    saved.active &&
      saved.guardian_name === ra.guardian_name &&
      one(await B(byId(other)), "B unchanged").active,
    "Unauthorized mutation",
  );
  check((await C("students?select=id")).length === 2, "Accountant roster");
  check(one(await A(byId(first)), "Recheck A").active, "Foreign deactivation");
  const session = one(
    await C("academic_sessions?select=id"),
    "Accountant session access",
  );
  await C(
    "batches",
    "POST",
    { institute_id: a, session_id: session.id, name },
    "denied",
  );
  await C(
    "academic_sessions",
    "POST",
    { name, institute_id: a, starts_on: "2026-01-01", ends_on: "2026-12-31" },
    "denied",
  );
  console.log(
    "PASS anonymous, suspended, accountant, admin, cross-tenant and ID checks",
  );
  const members = "institute_memberships?institute_id=eq." + a + "&user_id=eq.";
  check(
    (await A("institute_memberships")).length === 3 &&
      one(await C("institute_memberships"), "Accountant membership").user_id ===
        account,
    "Membership visibility",
  );
  await C(members + account, "PATCH", { role: "admin" }, "denied");
  await A(members + admin, "PATCH", { status: "suspended" }, "denied");
  await S(members + suspended, "PATCH", { status: "active" }, "denied");
  for (const api of [A, C])
    await api(
      "institute_subscriptions?institute_id=eq." + a,
      "PATCH",
      { plan_code: "growth" },
      "denied",
    );
  check(
    (await C("audit_logs?limit=1")).length === 0,
    "Accountant audit access",
  );
  const event = one(
    await A("audit_logs?record_id=eq." + second + "&operation=eq.INSERT"),
    "Admission audit",
  );
  check(
    event.actor_id === account &&
      event.institute_id === a &&
      Number.isSafeInteger(event.id),
    "Audit actor",
  );
  check(
    (await B("audit_logs?id=eq." + event.id)).length === 0,
    "Foreign audit visible",
  );
  await A(
    "audit_logs?id=eq." + event.id,
    "PATCH",
    { operation: "Forged" },
    "denied",
  );
  await A(
    "audit_logs",
    "POST",
    {
      institute_id: a,
      entity: "students",
      record_id: second,
      operation: "Forged",
    },
    "denied",
  );
  check(
    one(await A("audit_logs?id=eq." + event.id), "Audit preserved")
      .operation === "INSERT",
    "Audit altered",
  );
  console.log("PASS membership, subscription and audit protections");
  // Exercise the accountant limit through one atomic bulk request.
  await C("students", "POST", Array(249).fill(ra), "limit");
  check((await A("students?select=id")).length === 2, "Partial bulk admission");
  console.log("PASS Starter limit and atomic rollback");
}
main().catch((error) => {
  console.error("FAIL", error.message);
  process.exitCode = 1;
});
