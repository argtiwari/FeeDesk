import { expect, test, type Page } from "@playwright/test";

const fixture = "https://myfeedeskfixtureonly.supabase.co";
const enabled =
  process.env.NEXT_PUBLIC_SUPABASE_URL === fixture &&
  process.env.NEXT_PUBLIC_CLASSES_ENABLED === "true";

const user = {
  id: "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902",
  email: "staff@example.com",
  user_metadata: { role: "admin" },
};

const instA = {
  id: "af7c5a3d-3971-4a67-a430-e6315730c085",
  name: "Riverside Academy",
};
const instB = {
  id: "b99c5a3d-3971-4a67-a430-e6315730c099",
  name: "Sunrise Coaching",
};

type DbRow = Record<string, unknown>;

async function setupMock(
  page: Page,
  opts?: {
    role?: "admin" | "accountant";
    empty?: boolean;
    subStatus?: "active" | "expired" | "suspended";
    missingMigration?: boolean;
    failNextLoad?: boolean;
    duplicateNextCreate?: boolean;
    rpcDelayMs?: number;
    multiInstitute?: boolean;
    largeRoster?: boolean;
    specialBatches?: boolean;
    emptyStudentPages?: boolean;
  },
) {
  let seq = 100;
  const uid = (prefix: string) =>
    `${prefix}-0000-0000-0000-${String(seq++).padStart(12, "0")}`;

  const largeActiveStudents: DbRow[] = opts?.largeRoster
    ? Array.from({ length: 1250 }, (_, i) => ({
        id: `40000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
        institute_id: instA.id,
        batch_id:
          i < 500
            ? "30000000-0000-0000-0000-000000000001"
            : i < 950
              ? "30000000-0000-0000-0000-000000000002"
              : "30000000-0000-0000-0000-000000000003",
        active: true,
      }))
    : [];
  const largeInactiveStudents: DbRow[] = opts?.largeRoster
    ? Array.from({ length: 35 }, (_, i) => ({
        id: `50000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
        institute_id: instA.id,
        batch_id: "30000000-0000-0000-0000-000000000001",
        active: false,
      }))
    : [];

  const defaultStudents: DbRow[] = opts?.specialBatches
    ? Array.from({ length: 20 }, (_, i) => ({
        id: `40000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
        institute_id: instA.id,
        batch_id: "30000000-0000-0000-0000-000000000002", // Full batch: 20/20
        active: true,
      }))
    : [
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `40000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
          institute_id: instA.id,
          batch_id: "30000000-0000-0000-0000-000000000001",
          active: true,
        })),
        ...Array.from({ length: 8 }, (_, i) => ({
          id: `40000000-0000-0000-0000-${String(i + 101).padStart(12, "0")}`,
          institute_id: instA.id,
          batch_id: "30000000-0000-0000-0000-000000000002",
          active: true,
        })),
        ...Array.from({ length: 5 }, (_, i) => ({
          id: `40000000-0000-0000-0000-${String(i + 201).padStart(12, "0")}`,
          institute_id: instA.id,
          batch_id: "30000000-0000-0000-0000-000000000003",
          active: true,
        })),
      ];

  const state = {
    role: opts?.role ?? "admin",
    subStatus: opts?.subStatus ?? "active",
    missingMigration: opts?.missingMigration ?? false,
    failNextLoad: opts?.failNextLoad ?? false,
    duplicateNextCreate: opts?.duplicateNextCreate ?? false,
    rpcDelayMs: opts?.rpcDelayMs ?? 0,
    delayFirstClassesMs: 0,
    classesLoadSeq: 0,
    studentCountsCalls: [] as DbRow[],
    studentPageRequests: 0,
    rpcCalls: [] as { name: string; body: DbRow }[],
    sessions: (opts?.empty
      ? []
      : [
          {
            institute_id: instA.id,
            id: "10000000-0000-0000-0000-000000000001",
            name: "2026–27",
            kind: "dated",
            starts_on: "2026-04-01",
            ends_on: "2027-03-31",
            status: "active",
            archived_at: null,
            created_at: "2026-04-01T00:00:00Z",
            updated_at: "2026-04-01T00:00:00Z",
          },
          {
            institute_id: instA.id,
            id: "10000000-0000-0000-0000-000000000002",
            name: "Year-round",
            kind: "ongoing",
            starts_on: null,
            ends_on: null,
            status: "active",
            archived_at: null,
            created_at: "2026-05-01T00:00:00Z",
            updated_at: "2026-05-01T00:00:00Z",
          },
          // Other institute's session with colliding name — must never leak across tenants.
          {
            institute_id: instB.id,
            id: "19999999-0000-0000-0000-000000000099",
            name: "2026–27",
            kind: "dated",
            starts_on: "2026-04-01",
            ends_on: "2027-03-31",
            status: "active",
            archived_at: null,
            created_at: "2026-04-01T00:00:00Z",
            updated_at: "2026-04-01T00:00:00Z",
          },
        ]) as DbRow[],
    classes: (opts?.empty
      ? []
      : [
          {
            institute_id: instA.id,
            id: "20000000-0000-0000-0000-000000000001",
            session_id: "10000000-0000-0000-0000-000000000001",
            name: "Class 10 Maths",
            description: "Board preparation batch",
            monthly_fee_paise: 150000,
            status: "active",
            archived_at: null,
            created_at: "2026-04-02T00:00:00Z",
            updated_at: "2026-04-02T00:00:00Z",
          },
          {
            institute_id: instA.id,
            id: "20000000-0000-0000-0000-000000000002",
            session_id: "10000000-0000-0000-0000-000000000002",
            name: "Junior Cricket",
            description: "Evening coaching program",
            monthly_fee_paise: 120000,
            status: "active",
            archived_at: null,
            created_at: "2026-05-02T00:00:00Z",
            updated_at: "2026-05-02T00:00:00Z",
          },
          {
            institute_id: instB.id,
            id: "29999999-0000-0000-0000-000000000099",
            session_id: "19999999-0000-0000-0000-000000000099",
            name: "Secret Other Institute Class",
            description: "Sunrise exclusive class",
            monthly_fee_paise: 90000,
            status: "active",
            archived_at: null,
            created_at: "2026-04-02T00:00:00Z",
            updated_at: "2026-04-02T00:00:00Z",
          },
        ]) as DbRow[],
    batches: (opts?.empty
      ? []
      : [
          {
            institute_id: instA.id,
            id: "30000000-0000-0000-0000-000000000001",
            session_id: "10000000-0000-0000-0000-000000000001",
            class_id: "20000000-0000-0000-0000-000000000001",
            name: "Morning 7am",
            is_default: true,
            days: ["Mon", "Wed", "Fri"],
            start_time: "07:00:00",
            end_time: "08:30:00",
            capacity: opts?.largeRoster ? 600 : opts?.specialBatches ? 15 : 25,
            monthly_fee_paise: null,
            status: "active",
            archived_at: null,
            created_at: "2026-04-02T00:00:00Z",
            updated_at: "2026-04-02T00:00:00Z",
          },
          {
            institute_id: instA.id,
            id: "30000000-0000-0000-0000-000000000002",
            session_id: "10000000-0000-0000-0000-000000000001",
            class_id: "20000000-0000-0000-0000-000000000001",
            name: "Evening 5pm",
            is_default: false,
            days: ["Tue", "Thu", "Sat"],
            start_time: "17:00:00",
            end_time: "18:30:00",
            capacity: opts?.largeRoster ? 500 : 20,
            monthly_fee_paise: 170000,
            status: "active",
            archived_at: null,
            created_at: "2026-04-03T00:00:00Z",
            updated_at: "2026-04-03T00:00:00Z",
          },
          {
            institute_id: instA.id,
            id: "30000000-0000-0000-0000-000000000003",
            session_id: "10000000-0000-0000-0000-000000000002",
            class_id: "20000000-0000-0000-0000-000000000002",
            name: "Main batch",
            is_default: true,
            days: ["Sat", "Sun"],
            start_time: "06:30:00",
            end_time: "08:00:00",
            capacity: null,
            monthly_fee_paise: null,
            status: opts?.specialBatches ? "archived" : "active",
            archived_at: opts?.specialBatches ? "2026-06-01T00:00:00Z" : null,
            created_at: "2026-05-02T00:00:00Z",
            updated_at: "2026-05-02T00:00:00Z",
          },
          {
            institute_id: instB.id,
            id: "39999999-0000-0000-0000-000000000099",
            session_id: "19999999-0000-0000-0000-000000000099",
            class_id: "29999999-0000-0000-0000-000000000099",
            name: "Sunrise Batch",
            is_default: true,
            days: ["Mon", "Fri"],
            start_time: "16:00:00",
            end_time: "17:00:00",
            capacity: 30,
            monthly_fee_paise: null,
            status: "active",
            archived_at: null,
            created_at: "2026-04-02T00:00:00Z",
            updated_at: "2026-04-02T00:00:00Z",
          },
        ]) as DbRow[],
    students: (opts?.empty
      ? []
      : opts?.largeRoster
        ? [...largeActiveStudents, ...largeInactiveStudents]
        : defaultStudents) as DbRow[],
    badFilterSeen: false,
  };

  const allowedIds = new Set(
    opts?.multiInstitute ? [instA.id, instB.id] : [instA.id],
  );
  const parseEqInst = (url: URL) =>
    (url.searchParams.get("institute_id") ?? "").replace(/^eq\./, "");

  await page.route("**/*.supabase.co/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== fixture) return route.abort();
    const send = (json: unknown, status = 200) =>
      route.fulfill({
        status,
        json,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "GET,POST,OPTIONS",
        },
      });
    if (request.method() === "OPTIONS") return send({});

    const p = url.pathname;
    if (p === "/auth/v1/token") {
      return send({
        user,
        access_token: "test-access",
        refresh_token: "test-refresh",
        expires_in: 3600,
        token_type: "bearer",
      });
    }
    if (p === "/auth/v1/user") return send(user);
    if (p === "/auth/v1/logout") return send({});
    if (p === "/rest/v1/institute_memberships") {
      const rows = opts?.multiInstitute
        ? [
            { role: state.role, institute_id: instA.id },
            { role: state.role, institute_id: instB.id },
          ]
        : [{ role: state.role, institute_id: instA.id }];
      return send(rows);
    }
    if (p === "/rest/v1/profiles") {
      return send([{ display_name: "Anika Shah" }]);
    }
    if (p === "/rest/v1/institutes") {
      return send(opts?.multiInstitute ? [instA, instB] : [instA]);
    }
    if (p === "/rest/v1/institute_subscriptions") {
      const eq = parseEqInst(url);
      if (!allowedIds.has(eq)) state.badFilterSeen = true;
      return send({
        institute_id: eq || instA.id,
        plan_code: opts?.largeRoster ? "growth" : "free",
        billing_interval: opts?.largeRoster ? "monthly" : "free",
        status: state.subStatus === "suspended" ? "suspended" : "active",
        starts_at: "2026-01-01T00:00:00Z",
        expires_at:
          state.subStatus === "expired" ? "2026-02-01T00:00:00Z" : null,
      });
    }
    if (p === "/rest/v1/subscription_plans") {
      return send({ student_limit: opts?.largeRoster ? 1500 : 49 });
    }
    if (p === "/rest/v1/academic_sessions") {
      if (state.missingMigration) {
        return send(
          {
            code: "42P01",
            message: 'relation "public.academic_sessions" does not exist',
          },
          404,
        );
      }
      if (state.failNextLoad) {
        return send({ message: "Database temporarily unavailable" }, 500);
      }
      const eq = parseEqInst(url);
      if (!allowedIds.has(eq)) state.badFilterSeen = true;
      return send(state.sessions.filter((s) => s.institute_id === eq));
    }
    if (p === "/rest/v1/classes") {
      state.classesLoadSeq++;
      const thisSeq = state.classesLoadSeq;
      if (thisSeq === 1 && state.delayFirstClassesMs > 0) {
        await new Promise((r) => setTimeout(r, state.delayFirstClassesMs));
      }
      if (state.missingMigration) {
        return send(
          {
            code: "PGRST205",
            message: "Could not find the table 'public.classes'",
          },
          404,
        );
      }
      const eq = parseEqInst(url);
      if (!allowedIds.has(eq)) state.badFilterSeen = true;
      return send(state.classes.filter((c) => c.institute_id === eq));
    }
    if (p === "/rest/v1/batches") {
      const eq = parseEqInst(url);
      if (!allowedIds.has(eq)) state.badFilterSeen = true;
      return send(state.batches.filter((b) => b.institute_id === eq));
    }
    if (p === "/rest/v1/students") {
      state.studentPageRequests++;
      if (opts?.emptyStudentPages) return send([]);
      const eq = parseEqInst(url);
      if (!allowedIds.has(eq)) state.badFilterSeen = true;
      const gtRaw = url.searchParams.get("id") ?? "";
      const gtId = gtRaw.startsWith("gt.") ? gtRaw.slice(3) : "";
      const limit = Math.min(
        1000,
        Number(url.searchParams.get("limit") ?? 1000) || 1000,
      );
      const filtered = state.students
        .filter((s) => s.institute_id === eq && s.active)
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .filter((s) => !gtId || String(s.id) > gtId)
        .slice(0, limit)
        .map((s) => ({ id: s.id, batch_id: s.batch_id }));
      return send(filtered);
    }

    if (p.startsWith("/rest/v1/rpc/")) {
      if (state.rpcDelayMs) {
        await new Promise((r) => setTimeout(r, state.rpcDelayMs));
      }
      const name = p.replace("/rest/v1/rpc/", "");
      const body = request.postDataJSON() as DbRow;
      state.rpcCalls.push({ name, body });

      if (name === "student_counts") {
        state.studentCountsCalls.push(body);
        const instId = String(body.p_institute_id ?? "");
        const batId = body.p_batch_id ? String(body.p_batch_id) : null;
        if (!allowedIds.has(instId)) return send([]);
        const pool = state.students.filter(
          (s) => s.institute_id === instId && (!batId || s.batch_id === batId),
        );
        const active_count = pool.filter((s) => s.active).length;
        const inactive_count = pool.filter((s) => !s.active).length;
        const batch = batId
          ? state.batches.find((b) => b.id === batId)
          : undefined;
        return send([
          {
            active_count,
            inactive_count,
            student_limit: opts?.largeRoster ? 1500 : 49,
            batch_capacity: batch ? (batch.capacity ?? null) : null,
          },
        ]);
      }

      if (state.missingMigration) {
        return send(
          { code: "PGRST202", message: "Could not find the function" },
          404,
        );
      }
      if (state.duplicateNextCreate && name.startsWith("create_")) {
        state.duplicateNextCreate = false;
        return send(
          {
            code: "23505",
            message: "duplicate key value violates unique constraint",
          },
          409,
        );
      }
      const now = new Date().toISOString();
      if (name === "create_session") {
        const row: DbRow = {
          institute_id: body.p_institute_id,
          id: uid("10000000"),
          name: body.p_name,
          kind: body.p_kind,
          starts_on: body.p_starts_on,
          ends_on: body.p_ends_on,
          status: "active",
          archived_at: null,
          created_at: now,
          updated_at: now,
        };
        state.sessions.unshift(row);
        return send(row);
      }
      if (name === "create_class") {
        const row: DbRow = {
          institute_id: body.p_institute_id,
          id: uid("20000000"),
          session_id: body.p_session_id,
          name: body.p_name,
          description: body.p_description,
          monthly_fee_paise: body.p_monthly_fee_paise,
          status: "active",
          archived_at: null,
          created_at: now,
          updated_at: now,
        };
        state.classes.push(row);
        if (body.p_auto_create_batch) {
          state.batches.push({
            institute_id: body.p_institute_id,
            id: uid("30000000"),
            session_id: body.p_session_id,
            class_id: row.id,
            name: body.p_default_batch_name ?? "Main batch",
            is_default: true,
            days: null,
            start_time: null,
            end_time: null,
            capacity: null,
            monthly_fee_paise: null,
            status: "active",
            archived_at: null,
            created_at: now,
            updated_at: now,
          });
        }
        return send(row);
      }
      if (name === "create_batch") {
        const row: DbRow = {
          institute_id: body.p_institute_id,
          id: uid("30000000"),
          session_id: body.p_session_id,
          class_id: body.p_class_id,
          name: body.p_name,
          is_default: body.p_is_default,
          days: body.p_days,
          start_time: body.p_start_time ? `${body.p_start_time}:00` : null,
          end_time: body.p_end_time ? `${body.p_end_time}:00` : null,
          capacity: body.p_capacity,
          monthly_fee_paise: body.p_monthly_fee_paise,
          status: "active",
          archived_at: null,
          created_at: now,
          updated_at: now,
        };
        state.batches.push(row);
        return send(row);
      }
      if (name === "update_batch") {
        const row = state.batches.find((b) => b.id === body.p_batch_id);
        if (!row) return send({ code: "P0002", message: "Not found" }, 404);
        Object.assign(row, {
          name: body.p_name,
          is_default: body.p_is_default,
          days: body.p_days,
          start_time: body.p_start_time ? `${body.p_start_time}:00` : null,
          end_time: body.p_end_time ? `${body.p_end_time}:00` : null,
          capacity: body.p_capacity,
          monthly_fee_paise: body.p_monthly_fee_paise,
          updated_at: now,
        });
        return send(row);
      }
      if (name === "set_batch_status") {
        const row = state.batches.find((b) => b.id === body.p_batch_id);
        if (!row) return send({ code: "P0002", message: "Not found" }, 404);
        row.status = body.p_status;
        row.archived_at = body.p_status === "archived" ? now : null;
        return send(row);
      }
      return send({ code: "PGRST202", message: "Unknown RPC " + name }, 404);
    }

    return route.abort();
  });

  return state;
}

async function loginAndOpenClasses(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-only");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await page
    .locator("aside nav, .mobile nav")
    .getByRole("link", { name: "Classes" })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Classes", exact: true }),
  ).toBeVisible();
}

if (enabled) {
  test("first-time guided setup creates session, class and default batch", async ({
    page,
    viewport,
  }) => {
    const state = await setupMock(page, { empty: true });
    await loginAndOpenClasses(page);

    await expect(
      page.getByRole("heading", {
        name: /Set up classes for Riverside Academy/,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);
    // 0 active students -> zero paginated student scan requests.
    expect(state.studentPageRequests).toBe(0);

    if (
      process.env.CLASSES_SHOTS &&
      (viewport!.width === 1440 || viewport!.width === 390)
    ) {
      await page.screenshot({
        path: `${process.env.CLASSES_SHOTS}/empty-setup-${viewport!.width}.png`,
        fullPage: true,
      });
    }

    await page.getByRole("tab", { name: "Year-round ongoing" }).click();
    await page.getByRole("button", { name: "Save session & continue" }).click();
    await expect(page.getByText(/Session saved:/)).toBeVisible();

    await page
      .getByLabel(/First class or program name/)
      .fill("Class 8 Science");
    await page.getByLabel(/Default monthly fee/).fill("1400");
    await page.getByRole("button", { name: "Continue to batch setup" }).click();
    await page.getByRole("button", { name: "Create class & finish" }).click();

    await expect(
      page.getByRole("heading", { name: "Your first class is ready" }),
    ).toBeVisible();
    expect(
      state.rpcCalls
        .filter((c) => c.name !== "student_counts")
        .map((c) => c.name),
    ).toEqual(["create_session", "create_class"]);
    expect(
      state.rpcCalls.find((c) => c.name === "create_class")?.body
        .p_auto_create_batch,
    ).toBe(true);
    expect(
      state.rpcCalls.find((c) => c.name === "create_class")?.body
        .p_monthly_fee_paise,
    ).toBe(140000);
    expect(state.badFilterSeen).toBe(false);

    await page.getByRole("button", { name: "Open Classes workspace" }).click();
    await expect(
      page.getByRole("heading", { name: "Class 8 Science" }),
    ).toBeVisible();
    await expect(page.getByText("Main batch")).toBeVisible();
  });

  test("populated workspace, search, CRUD, reload persistence and isolation", async ({
    page,
    viewport,
  }) => {
    const state = await setupMock(page);
    await loginAndOpenClasses(page);

    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toBeVisible();
    await expect(page.getByText("25 / 49")).toBeVisible();
    await expect(page.getByText("Secret Other Institute Class")).toHaveCount(0);
    expect(state.badFilterSeen).toBe(false);

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);

    if (
      process.env.CLASSES_SHOTS &&
      (viewport!.width === 1440 || viewport!.width === 390)
    ) {
      await page.screenshot({
        path: `${process.env.CLASSES_SHOTS}/populated-${viewport!.width}.png`,
        fullPage: true,
      });
    }

    // Search filters down accurately.
    await page.getByLabel("Search classes or batches").fill("Cricket");
    await expect(
      page.getByRole("heading", { name: "Junior Cricket" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toHaveCount(0);
    await page.getByLabel("Search classes or batches").fill("");

    // Dirty guard protects unsaved edits.
    await page.getByRole("button", { name: "New class" }).click();
    await page.getByLabel(/Class \/ program name/).fill("Physics Lab");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Discard unsaved changes?")).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();

    // Duplicate error surfaces cleanly without closing dialog.
    state.duplicateNextCreate = true;
    await page.getByRole("button", { name: "New class" }).click();
    await page.getByLabel(/Class \/ program name/).fill("Class 10 Maths");
    await page.getByRole("button", { name: "Create class" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "already exists" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard" }).click();

    // Create batch with double-submit protection.
    state.rpcDelayMs = 150;
    await page.getByRole("button", { name: "Add batch" }).first().click();
    await page.getByLabel(/Batch name/).fill("Weekend Doubt");
    await page.getByLabel(/Seat limit/).fill("15");
    await page.locator(".ci-modal form").evaluate((form) => {
      if (!(form instanceof HTMLFormElement)) throw new Error("Expected form");
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(
      page.locator(".ci-batch-row").getByText("Weekend Doubt", { exact: true }),
    ).toBeVisible();
    expect(state.rpcCalls.filter((c) => c.name === "create_batch").length).toBe(
      1,
    );
    state.rpcDelayMs = 0;

    // Reload verifies database read persistence.
    await page.reload();
    await page
      .locator("aside nav, .mobile nav")
      .getByRole("link", { name: "Classes" })
      .first()
      .click();
    await expect(
      page.locator(".ci-batch-row").getByText("Weekend Doubt", { exact: true }),
    ).toBeVisible();

    // Archive and view in Archived tab.
    await page
      .getByRole("button", { name: "Archive batch Weekend Doubt" })
      .click();
    await page.getByRole("button", { name: "Confirm archive" }).click();
    await expect(
      page.locator(".ci-batch-row").getByText("Weekend Doubt", { exact: true }),
    ).toHaveCount(0);
    await page.getByRole("tab", { name: "Archived" }).click();
    await expect(
      page.locator(".ci-batch-row").getByText("Weekend Doubt", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Admissions closed")).toBeVisible();
  });

  test("handles >1,000 students accurately with student_counts and bounded pagination", async ({
    page,
  }) => {
    const state = await setupMock(page, { largeRoster: true });
    await loginAndOpenClasses(page);

    await expect(page.getByText("1250 / 1500")).toBeVisible();
    await expect(
      page.getByText(/250 plan places left · 35 inactive/),
    ).toBeVisible();
    await expect(page.getByText("500/600 seats (100 left)")).toBeVisible();
    await expect(page.getByText("450/500 seats (50 left)")).toBeVisible();
    await expect(page.getByText("300 enrolled · Unlimited")).toBeVisible();
    // Pre- and post-student_counts bracket (2 calls) + 2 bounded keyset pages (no N+1 per batch).
    expect(state.studentCountsCalls.length).toBe(2);
    expect(state.studentPageRequests).toBe(2);
  });

  test("shows empty, full, and archived batch states accurately", async ({
    page,
  }) => {
    await setupMock(page, { specialBatches: true });
    await loginAndOpenClasses(page);

    await expect(page.getByText("0/15 seats (15 left)")).toBeVisible();
    await expect(page.getByText("20/20 seats (0 left)")).toBeVisible();
    await expect(page.getByText("Full", { exact: true })).toBeVisible();
    await expect(page.getByText("Main batch")).toHaveCount(0);

    await page.getByRole("tab", { name: "Archived" }).click();
    await expect(page.getByText("Main batch")).toBeVisible();
    await expect(page.getByText("Admissions closed")).toBeVisible();
  });

  test("switches institutes cleanly and drops stale in-flight responses", async ({
    page,
  }) => {
    const state = await setupMock(page, { multiInstitute: true });
    // Delay the very first classes response for Institute A (simulates slow network).
    state.delayFirstClassesMs = 800;
    await page.goto("/login/");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill("fixture-only");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    await page
      .locator("aside nav, .mobile nav")
      .getByRole("link", { name: "Classes" })
      .first()
      .click();

    // While Institute A's classes request is still in flight, switch immediately to Institute B.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByLabel("Institute").selectOption({ label: instB.name });
    state.delayFirstClassesMs = 0;
    await page
      .locator("aside nav, .mobile nav")
      .getByRole("link", { name: "Classes" })
      .first()
      .click();

    // Wait past Institute A's delayed response and confirm B stays cleanly displayed.
    await page.waitForTimeout(950);
    await expect(
      page.getByRole("heading", { name: "Secret Other Institute Class" }),
    ).toBeVisible();
    await expect(page.getByText("Sunrise Batch")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toHaveCount(0);
    expect(state.badFilterSeen).toBe(false);
  });

  test("accountant and expired subscription remain read-only", async ({
    page,
  }) => {
    const state = await setupMock(page, { role: "accountant" });
    await loginAndOpenClasses(page);
    await expect(page.getByText(/Read-only view/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "New class" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("button", { name: "Add batch" })).toHaveCount(
      0,
    );

    // Expired admin keeps read access with warning banner.
    state.role = "admin";
    state.subStatus = "expired";
    await page.reload();
    await page
      .locator("aside nav, .mobile nav")
      .getByRole("link", { name: "Classes" })
      .first()
      .click();
    await expect(page.getByText(/Subscription is read-only/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "New class" })).toHaveCount(
      0,
    );
  });

  test("shows incomplete occupancy banner honestly on unexpected empty pages", async ({
    page,
  }) => {
    await setupMock(page, { emptyStudentPages: true });
    await loginAndOpenClasses(page);

    await expect(
      page.getByText(
        /Per-batch occupancy is incomplete or changed while loading/,
      ),
    ).toBeVisible();
    await expect(page.getByText("25 / 49")).toBeVisible();
    await expect(page.getByText("Seat limit: 25")).toBeVisible();
    await expect(page.getByText("0/25 seats")).toHaveCount(0);
  });

  test("handles missing migration and network retry without fictional fallback", async ({
    page,
  }) => {
    const state = await setupMock(page, { missingMigration: true });
    await loginAndOpenClasses(page);
    await expect(
      page.getByText(/Classes & batches setup is not enabled yet/),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("The Hunt Football");

    state.missingMigration = false;
    state.failNextLoad = true;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(
      page.getByText(/Could not load classes and batches/),
    ).toBeVisible();

    state.failNextLoad = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(
      page.getByRole("heading", { name: "Class 10 Maths" }),
    ).toBeVisible();
  });
}

if (process.env.NEXT_PUBLIC_SUPABASE_URL === fixture && !enabled) {
  test("disabled classes do not load hierarchy", async ({ page }) => {
    const state = await setupMock(page);
    await loginAndOpenClasses(page);
    await expect(page.getByText("Classes coming soon")).toBeVisible();
    expect(state.classesLoadSeq).toBe(0);
    expect(state.rpcCalls).toHaveLength(0);
  });
}

// One shared, intercepted roster drives both workspaces, including the occupancy scan.
if (enabled && process.env.NEXT_PUBLIC_STUDENTS_ENABLED === "true") {
  test("connected enrollment updates both batch counts and history across workspace switches", async ({
    page,
  }) => {
    const state = await setupMock(page, { empty: true, multiInstitute: true });
    const events: DbRow[] = [];
    const keys = new Set<string>();
    await page.route(fixture + "/rest/v1/rpc/*", async (route) => {
      const request = route.request();
      const op = request.url().split("/").at(-1)!;
      if (
        ![
          "search_students",
          "get_student_profile",
          "check_student_duplicates",
          "admit_student",
          "update_student_profile",
          "transfer_student_batch",
          "deactivate_student",
          "reactivate_student",
        ].includes(op)
      )
        return route.fallback();
      const body = request.postDataJSON();
      const send = (json: unknown) =>
        route.fulfill({
          json,
          headers: { "access-control-allow-origin": "*" },
        });
      const rows = state.students.filter(
        (s) => s.institute_id === body.p_institute_id,
      );
      if (op === "search_students")
        return send(
          rows.filter(
            (s) => body.p_active === null || s.active === body.p_active,
          ),
        );
      expect(body.p_institute_id).toBe(instA.id);
      if (op === "check_student_duplicates") return send([]);
      const student = rows[0];
      if (op === "get_student_profile") return send({ student, events });
      expect(body.p_request_key).toBeTruthy();
      expect(keys.has(body.p_request_key)).toBe(false);
      keys.add(body.p_request_key);
      if (op === "admit_student") {
        expect(rows).toHaveLength(0);
        expect(body.p_batch_id).toBe(state.batches[0].id);
        state.students.push({
          id: "student-1",
          institute_id: instA.id,
          student_id: "STU-0001",
          name: body.p_name,
          mobile: body.p_mobile,
          guardian_name: body.p_guardian_name,
          admitted_on: body.p_admitted_on,
          batch_id: body.p_batch_id,
          active: true,
          version: 1,
          whatsapp_same: true,
        });
      } else {
        expect(body.p_student_id).toBe(student.id);
        expect(body.p_expected_version).toBe(student.version);
        student.version = Number(student.version) + 1;
        if (body.p_name) student.name = body.p_name;
        student.active = op !== "deactivate_student";
        if (body.p_target_batch_id) student.batch_id = body.p_target_batch_id;
      }
      const event_type = (
        {
          admit_student: "admitted",
          update_student_profile: "updated",
          transfer_student_batch: "transferred",
          deactivate_student: "deactivated",
          reactivate_student: "reactivated",
        } as Record<string, string>
      )[op];
      events.unshift({
        event_type,
        id: keys.size,
        effective_date: body.p_effective_date ?? body.p_admitted_on,
        to_batch_id: state.students[0].batch_id,
      });
      return send({
        student: state.students[0],
        event_id: keys.size,
        replayed: false,
      });
    });
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    const visit = (name: string) =>
      page.getByRole("link", { name, exact: true }).click();
    await loginAndOpenClasses(page);
    await page.getByRole("tab", { name: "Year-round ongoing" }).click();
    await click("Save session & continue");
    await page.getByLabel(/First class or program name/).fill("English");
    await click("Continue to batch setup");
    await click("Create class & finish");
    await click("Open Classes workspace");
    await click("Add batch");
    await page.getByLabel(/Batch name/).fill("Evening");
    await page.getByLabel(/Seat limit/).fill("15");
    await click("Create batch");
    const counts = async (main: number, evening: number) => {
      await expect(
        page.getByText(main + evening + " / 49", { exact: true }),
      ).toBeVisible();
      await expect(
        page.locator(".ci-batch-row").filter({ hasText: "Main batch" }),
      ).toContainText(main + " enrolled");
      await expect(
        page.locator(".ci-batch-row").filter({ hasText: "Evening" }),
      ).toContainText(evening + "/15 seats");
    };
    await counts(0, 0);
    await visit("Students");
    await click("Add student");
    await page.fill("#adm-name", "Tara Rao");
    await page.fill("#adm-guardian", "Ravi Rao");
    await page.fill("#adm-mobile", "9876543210");
    await page.selectOption("#adm-class", String(state.classes[0].id));
    await expect(
      page.getByRole("button", { name: "Save student" }),
    ).toBeEnabled();
    await page.locator(".sm-drawer-form").evaluate((f) => {
      if (!(f instanceof HTMLFormElement)) throw Error("Expected form");
      f.requestSubmit();
      f.requestSubmit();
    });
    const profile = page.getByRole("button", { name: /Open profile for Tara/ });
    await expect(profile).toBeVisible();
    expect(keys.size).toBe(1);
    await visit("Classes");
    await counts(1, 0);
    await visit("Students");
    await profile.click();
    await click("Edit details");
    await page.fill("#adm-name", "Tara Rani");
    await click("Save changes");
    await page
      .getByRole("button", { name: /Open profile for Tara Rani/ })
      .click();
    await click("Transfer");
    await page.selectOption("#move-target", String(state.batches[1].id));
    await click("Confirm transfer");
    await expect(page.getByText("Transferred", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: /^(Back to students|Close)$/ })
      .click();
    await visit("Classes");
    await counts(0, 1);
    await visit("Students");
    await profile.click();
    await click("Deactivate");
    await click("Deactivate student");
    await expect(page.getByText("Deactivated", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: /^(Back to students|Close)$/ })
      .click();
    await visit("Classes");
    await counts(0, 0);
    await visit("Students");
    await page.getByRole("button", { name: /^Inactive/ }).click();
    await profile.click();
    await click("Reactivate");
    await page.selectOption("#move-target", String(state.batches[0].id));
    await click("Confirm reactivate");
    await expect(page.locator(".sm-history-top strong")).toHaveText([
      "Reactivated",
      "Deactivated",
      "Transferred",
      "Updated",
      "Admitted",
    ]);
    await page
      .getByRole("button", { name: /^(Back to students|Close)$/ })
      .click();
    await visit("Classes");
    await counts(1, 0);
    await click("Account menu");
    await page.getByLabel("Institute").selectOption({ label: instB.name });
    await visit("Students");
    await expect(page.getByText("No students found.")).toBeVisible();
    await expect(profile).toHaveCount(0);
    expect(state.badFilterSeen).toBe(false);
  });
}
