// No administrative API. Keep passwords, JWTs and response bodies out of logs.
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
const [file, confirm, key] = process.argv.slice(2);
const { version, stage, live, run, a, b, emails } = JSON.parse(
  readFileSync(file, "utf8"),
);
const uuid = (x) =>
  typeof x === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    x,
  );
class VerificationFailure extends Error {}
function check(value, label) {
  if (!value) throw new VerificationFailure(label);
}
check(
  version === "00600" &&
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
    if (expected === "hidden") {
      check(status === 200 && data === null, "Expected hidden profile");
      return;
    }
    if (["full", "duplicate", "stale"].includes(expected)) {
      check(
        status >= 400 &&
          status < 500 &&
          (expected !== "full" || data.message === "Batch capacity exceeded") &&
          data?.code ===
            { full: "23514", duplicate: "P0001", stale: "40001" }[expected],
        "Expected " + expected + " refusal",
      );
      return;
    }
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
  return { api, id: data.user.id, token: data.access_token };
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
    class_id: program.id,
    session_id: session.id,
  };
}
function admission(row, label) {
  return {
    p_institute_id: row.institute_id,
    p_batch_id: row.batch_id,
    p_name: name + " " + label,
    p_guardian_name: "Fictional guardian",
    p_mobile: "9000000001",
    p_request_key: run + "-" + label,
  };
}
async function write(api, op, args) {
  const result = one(await api("rpc/" + op, "POST", args), op);
  check(
    uuid(result.student?.id) &&
      result.student.institute_id === args.p_institute_id &&
      Number.isSafeInteger(result.student.version) &&
      Number.isSafeInteger(result.event_id),
    op + " response",
  );
  return result;
}
async function admit(api, row, n) {
  const result = await write(api, "admit_student", admission(row, String(n)));
  check(
    result.student.student_id === "STU-" + String(n).padStart(4, "0") &&
      !result.replayed,
    "Independent student numbering",
  );
  return result;
}
const byId = (id) => "students?select=id,active,guardian_name&id=eq." + id;
async function usage(api, tenant, expected, batch = null) {
  const counts = one(
    await api("rpc/student_counts", "POST", {
      p_institute_id: tenant,
      p_batch_id: batch,
    }),
    "Counts",
  );
  check(counts.active_count === expected, "Unexpected occupancy");
  if (!batch) {
    const term = one(await api("rpc/plan_usage", "POST", { tenant }), "Plan");
    check(
      term.students === expected &&
        term.student_limit === counts.student_limit &&
        term.student_limit === (tenant === a ? 250 : 49) &&
        term.plan === (tenant === a ? "starter" : "free") &&
        term.admins === 1 &&
        term.accountants === (tenant === a ? 1 : 0) &&
        term.status === "active",
      "Quota disagreement",
    );
  }
}
async function lifecycle(A, C, B, S, anon, ra, rb) {
  const original = await admit(A, ra, 1);
  const first = original.student.id;
  const other = (await admit(B, rb, 1)).student.id;
  const second = (await admit(C, ra, 2)).student.id;
  const retry = await write(A, "admit_student", admission(ra, "1"));
  check(
    retry.replayed &&
      retry.event_id === original.event_id &&
      retry.student.id === first,
    "Duplicate retry",
  );
  await C("rpc/admit_student", "POST", admission(ra, "1"), "denied");
  const match = await C("rpc/check_student_duplicates", "POST", {
    p_institute_id: a,
    p_name: original.student.name,
    p_mobile: original.student.mobile,
  });
  check(
    match.some(
      (m) => m.id === first && m.match_kind === "probable_duplicate",
    ) && match.some((m) => m.id === second && m.match_kind === "shared_mobile"),
    "Duplicate and sibling distinction",
  );
  await A(
    "rpc/admit_student",
    "POST",
    { ...admission(ra, "1"), p_request_key: run + "-dup" },
    "duplicate",
  );
  for (const [api, row] of [
    [S, ra],
    [anon, ra],
    [B, ra],
    [A, rb],
    [C, rb],
  ]) {
    await api("rpc/admit_student", "POST", admission(row, "denied"), "denied");
  }
  await C(
    "rpc/admit_student",
    "POST",
    { ...admission(ra, "import"), p_student_id: "IMP-1" },
    "denied",
  );
  // Direct writes are strictly negative permission probes.
  await A(
    "students?select=id",
    "POST",
    {
      institute_id: a,
      batch_id: ra.batch_id,
      name,
      guardian_name: name,
      mobile: "9000000001",
    },
    "denied",
  );
  await A(byId(first), "PATCH", { active: false }, "denied");
  for (const [api, id, foreign] of [
    [A, b, other],
    [C, b, other],
    [B, a, first],
    [S, a, first],
  ]) {
    check(!(await api(byId(foreign))).length, "Foreign student visible");
    check(
      !(await api("rpc/search_students", "POST", { p_institute_id: id }))
        .length,
      "Foreign search",
    );
    await api(
      "rpc/get_student_profile",
      "POST",
      { p_institute_id: id, p_student_id: foreign },
      "hidden",
    );
  }
  const profile = async (api) =>
    one(
      await api("rpc/get_student_profile", "POST", {
        p_institute_id: a,
        p_student_id: first,
      }),
      "Profile",
    );
  const limited = await profile(C);
  check(
    !limited.events.length &&
      !("address" in limited.student) &&
      !("remarks" in limited.student),
    "Limited profile",
  );
  const edit = {
    ...admission(ra, "1"),
    p_student_id: first,
    p_expected_version: original.student.version,
    p_admitted_on: original.student.admitted_on,
    p_guardian_name: "Updated",
    p_address: "Test street",
    p_request_key: run + "-edit",
  };
  delete edit.p_batch_id;
  for (const api of [B, C, S])
    await api("rpc/update_student_profile", "POST", edit, "denied");
  const edited = await write(A, "update_student_profile", edit);
  check(edited.student.address === "Test street", "Profile edit");
  await A(
    "rpc/update_student_profile",
    "POST",
    { ...edit, p_request_key: run + "-stale" },
    "stale",
  );
  const cleared = await write(A, "update_student_profile", {
    ...edit,
    p_address: null,
    p_clear_fields: ["address"],
    p_expected_version: edited.student.version,
    p_request_key: run + "-clear",
  });
  check(
    cleared.student.address === null &&
      cleared.student.guardian_name === "Updated",
    "Intentional clearing",
  );
  const target = one(
    await A("rpc/create_batch", "POST", {
      p_institute_id: a,
      p_session_id: ra.session_id,
      p_class_id: ra.class_id,
      p_name: "Second batch",
      p_capacity: 1,
    }),
    "Destination",
  );
  let current = cleared.student;
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  for (const [op, fields, total, source, dest] of [
    ["transfer_student_batch", { p_target_batch_id: target.id }, 2, 1, 1],
    ["deactivate_student", { p_reason_code: "Paused" }, 1, 1, 0],
    ["reactivate_student", { p_target_batch_id: ra.batch_id }, 2, 2, 0],
  ]) {
    const args = {
      p_institute_id: a,
      p_student_id: first,
      p_effective_date: date,
      p_request_key: run + "-" + op,
      p_expected_version: current.version,
      ...fields,
    };
    await C("rpc/" + op, "POST", args, "denied");
    const saved = await write(A, op, args);
    const again = await write(A, op, args);
    check(
      again.replayed &&
        again.event_id === saved.event_id &&
        saved.student.id === first &&
        saved.student.version === current.version + 1,
      op + " replay",
    );
    current = saved.student;
    await usage(A, a, total);
    await usage(C, a, source, ra.batch_id);
    await usage(A, a, dest, target.id);
    if (dest)
      await A(
        "rpc/admit_student",
        "POST",
        { ...admission(ra, "full"), p_batch_id: target.id },
        "full",
      );
  }
  const history = (await profile(A)).events;
  check(
    history.map((e) => e.event_type).join(",") ===
      "reactivated,deactivated,transferred,updated,updated,admitted",
    "Enrollment history",
  );
  check(
    (await C("student_enrollment_events?select=id")).length === 0,
    "Accountant history",
  );
  const results = await A("rpc/search_students", "POST", {
    p_institute_id: a,
    p_query: name,
    p_limit: 1,
  });
  const last = await A("rpc/search_students", "POST", {
    p_institute_id: a,
    p_query: name,
    p_after_id: one(results, "Page one").id,
    p_limit: 1,
  });
  check(
    new Set([results[0].id, one(last, "Page two").id]).size === 2,
    "Cursor",
  );
  return { first, second, other };
}
function pixel(red) {
  const chunk = (type, bytes = Buffer.alloc(0)) => {
    const data = Buffer.alloc(bytes.length + 12);
    data.writeUInt32BE(bytes.length);
    data.write(type, 4);
    bytes.copy(data, 8);
    data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4);
    return data;
  };
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000001000000010806000000", "hex")),
    chunk("IDAT", deflateSync(Buffer.from([0, red, 0, 100, 255]))),
    chunk("IEND"),
  ]);
}
async function verifyStorage([owner, accountant, foreign, suspended]) {
  const base = "https://" + stage + ".supabase.co/";
  const call = async (person, path, method = "GET", body) =>
    fetch(base + path, {
      method,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: person
        ? {
            apikey: key,
            Authorization: "Bearer " + person.token,
            ...(body ? { "Content-Type": "image/png" } : {}),
          }
        : {},
    });
  const change = async (person, body, expected) => {
    const response = await call(
      person,
      "functions/v1/institute-logo?tenant=" + a,
      body ? "POST" : "DELETE",
      body,
    );
    check(
      response.status === expected &&
        (await response.json()).ok === (expected === 200),
      "Logo operation HTTP " + response.status,
    );
  };
  const read = async (person, expected) => {
    const path =
      "storage/v1/object/" +
      (person ? "authenticated" : "public") +
      "/institute-logos/" +
      a +
      "/logo.png?v=" +
      Date.now();
    const response = await call(person, path);
    if (expected)
      check(
        response.status === 200 &&
          expected.equals(Buffer.from(await response.arrayBuffer())),
        "Incorrect private logo",
      );
    else {
      const error = await response.json();
      check(
        (person !== owner ||
          Number(error.statusCode) === 404 ||
          response.status === 404) &&
          [400, 403, 404].includes(response.status) &&
          [403, 404].includes(Number(error.statusCode) || response.status),
        "Expected private or absent logo",
      );
    }
  };
  const audit = () =>
    owner.api(
      "audit_logs?entity=eq.institute_logo&institute_id=eq." +
        a +
        "&order=id.asc",
    );
  check((await audit()).length === 0, "Use a fresh logo fixture");
  await read(owner);
  await change(owner, Buffer.from("invalid"), 400);
  for (const bytes of [pixel(10), pixel(230)]) {
    await change(owner, bytes, 200);
    for (const person of [foreign, suspended, undefined]) await read(person);
    for (const person of [accountant, foreign, suspended]) {
      await change(person, pixel(80), 403);
      await change(person, undefined, 403);
    }
    await read(owner, bytes);
    await read(accountant, bytes);
  }
  await change(owner, undefined, 200);
  await read(owner);
  const events = await audit();
  check(
    events.map((e) => e.operation).join(",") === "UPSERT,UPSERT,REMOVE" &&
      events.every((e) => e.actor_id === owner.id),
    "Logo audit",
  );
  console.log("PASS private logo permissions, replacement, removal and audit");
}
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
    "student_enrollment_events",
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
  const { first, second, other } = await lifecycle(A, C, B, S, anon, ra, rb);
  for (const table of tables)
    check(
      (
        await S(
          table + (table === "students" ? "?select=id&limit=1" : "?limit=1"),
        )
      ).length === 0,
      "Suspended read " + table,
    );
  await A("profiles?id=eq." + admin, "PATCH", { mobile: "9000000001" });
  await C("institutes?id=eq." + a, "PATCH", { city: "Blocked" }, "filtered");
  check(
    one(
      await A("institutes?id=eq." + a, "PATCH", { city: "Jamui" }),
      "Settings",
    ).city === "Jamui",
    "Institute change",
  );
  check(
    one(await A("profiles?select=mobile"), "Profile").mobile === "9000000001",
    "Profile change",
  );
  await A("institutes?id=eq." + b, "PATCH", { city: "Blocked" }, "filtered");
  check(
    one(await B("institutes?select=city"), "Foreign settings").city !==
      "Blocked",
    "Foreign edit",
  );
  const changes = await A(
    "audit_logs?entity=eq.institutes&operation=eq.UPDATE&record_id=eq." + a,
  );
  check(
    changes.some((row) => row.actor_id === admin),
    "Institute audit",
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
  await verifyStorage(people);
  // Test the smallest real plan boundary. The disposable SQL tests cover concurrent admission.
  const confirmed = {
    ...admission(rb, "1"),
    p_confirm_duplicate: true,
    p_request_key: run + "-confirmed",
  };
  const repeat = await write(B, "admit_student", confirmed);
  check(
    !repeat.replayed &&
      repeat.student.id !== other &&
      repeat.student.student_id === "STU-0002",
    "Duplicate confirmation",
  );
  for (let i = 3; i <= 49; i++) await admit(B, rb, i);
  await usage(B, b, 49);
  await B("rpc/admit_student", "POST", admission(rb, "50"), "limit");
  await usage(B, b, 49);
  await usage(C, a, 2);
  console.log("PASS Free limit, Starter usage and tenant isolation");
}
main().catch((error) => {
  console.error(
    "FAIL",
    error instanceof VerificationFailure
      ? error.message
      : "Transport or response failure. Stop and reconcile the disposable fixture.",
  );
  process.exitCode = 1;
});
