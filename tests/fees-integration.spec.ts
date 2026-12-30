import { expect, test, type Page } from "@playwright/test";

const fixture = "https://myfeedeskfixtureonly.supabase.co";
const configured = process.env.NEXT_PUBLIC_SUPABASE_URL === fixture;
const feesEnabled =
  configured && process.env.NEXT_PUBLIC_FEES_ENABLED === "true";

const adminUser = {
  id: "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902",
  email: "staff@example.com",
  user_metadata: { role: "admin" },
};
const acctUser = {
  id: "99b8fbf5-d40b-49c1-a8c2-554dd5c4e999",
  email: "acct@example.com",
  user_metadata: { role: "accountant" },
};

const instA = {
  id: "af7c5a3d-3971-4a67-a430-e6315730c085",
  name: "Riverside Academy",
};
const instB = {
  id: "b99c5a3d-3971-4a67-a430-e6315730c099",
  name: "Sunrise Coaching",
};
const batA = "33333333-3333-3333-3333-333333333333";
const clsB = "22222222-2222-2222-2222-222222222222";
const polA = "44444444-4444-4444-4444-444444444444";
const ruleA1 = "55555555-5555-5555-5555-555555555555";
const ruleA2 = "66666666-6666-6666-6666-666666666666";
const ruleB1 = "77777777-7777-7777-7777-777777777777";

type ScenarioOpts = {
  role?: "admin" | "accountant";
  subStatus?: "active" | "expired" | "suspended" | "scheduled";
  emptyConfig?: boolean;
  multiInstitute?: boolean;
  delayInstAMs?: number;
  feeErrorOnCall?: Record<number, { status: number; body: unknown }>;
  feeRawOnCall?: Record<number, unknown>;
  usageErrorOnCall?: Record<number, { status: number; body: unknown }>;
  authStatusAfterRevalidate?: number;
  membershipsAfterRevalidate?: { institute_id: string; role: string }[];
  nullFeeConfig?: boolean;
  nullUsage?: boolean;
  futureDates?: boolean;
  accountSwitch?: boolean;
};

async function setupMock(page: Page, opts: ScenarioOpts = {}) {
  const calls: { path: string; body: unknown }[] = [];
  const unexpectedRpcs: string[] = [];
  let feeCallCount = 0;
  let usageCallCount = 0;
  let userCallCount = 0;
  let currentEmail = "staff@example.com";

  const activeUser = () =>
    currentEmail === "acct@example.com" ? acctUser : adminUser;

  const usageFor = (id: string) => {
    if (opts.nullUsage) return null;
    if (id === instB.id) {
      return {
        plan: "free",
        interval: "free",
        expires: null,
        status: "active",
        students: 12,
        admins: 1,
        accountants: 0,
        student_limit: 49,
        admin_limit: 1,
        accountant_limit: 0,
      };
    }
    return {
      plan: "starter",
      interval: "monthly",
      expires:
        opts.subStatus === "expired"
          ? "2026-12-01T18:29:59Z"
          : "2027-01-31T18:29:59Z",
      status: opts.subStatus ?? "active",
      students: "32",
      admins: 1,
      accountants: 1,
      student_limit: 250,
      admin_limit: 1,
      accountant_limit: 1,
    };
  };

  const configFor = (id: string) => {
    if (opts.nullFeeConfig) return null;
    if (opts.emptyConfig) {
      return {
        categories: [],
        billing_settings: null,
        late_fee_policy: null,
        active_rules: [],
      };
    }
    if (id === instB.id) {
      return {
        categories: [
          {
            institute_id: instB.id,
            code: "tuition",
            name: "Sunrise Tuition",
            frequency: "monthly",
            is_custom: false,
            status: "active",
            archived_at: null,
          },
        ],
        billing_settings: null,
        late_fee_policy: null,
        active_rules: [
          {
            institute_id: instB.id,
            id: ruleB1,
            category_code: "tuition",
            scope: "class",
            class_id: clsB,
            batch_id: null,
            student_id: null,
            amount_paise: 80000,
            effective_from: "2026-12-01",
            note: "Sunrise private rate",
            status: "active",
            retired_on: null,
            version: 1,
          },
        ],
      };
    }
    const ruleDate = opts.futureDates ? "2099-04-01" : "2026-12-01";
    return {
      categories: [
        {
          institute_id: instA.id,
          code: "tuition",
          name: "Monthly Tuition",
          frequency: "monthly",
          is_custom: false,
          status: "active",
          archived_at: null,
        },
        {
          institute_id: instA.id,
          code: "sports_kit",
          name: "Sports Kit",
          frequency: "one_time",
          is_custom: true,
          status: "active",
          archived_at: null,
        },
      ],
      billing_settings: {
        institute_id: instA.id,
        generation_mode: "manual",
        billing_cycle: "calendar_month",
        first_month_mode: "pro_rata",
        free_last_n_days: 7,
        due_day: 10,
        advance_discount_min_months: 3,
        advance_discount_bps: 500,
        version: "2",
      },
      late_fee_policy: {
        institute_id: instA.id,
        id: polA,
        policy_version: 1,
        enabled: opts.futureDates ? true : false,
        due_day: 10,
        grace_days: 3,
        mode: "fixed",
        amount_paise: "5000",
        max_cap_paise: 0,
        apply_on_partial_balance: true,
        effective_from: ruleDate,
      },
      active_rules: [
        {
          institute_id: instA.id,
          id: ruleA1,
          category_code: "tuition",
          scope: "batch",
          class_id: null,
          batch_id: batA,
          student_id: null,
          amount_paise: "150000",
          effective_from: ruleDate,
          note: "Admin rule note (hidden in UI for accountants)",
          status: "active",
          retired_on: null,
          version: 1,
        },
        {
          institute_id: instA.id,
          id: ruleA2,
          category_code: "sports_kit",
          scope: "batch",
          class_id: null,
          batch_id: batA,
          student_id: null,
          amount_paise: 0,
          effective_from: "2026-12-01",
          note: null,
          status: "active",
          retired_on: null,
          version: 1,
        },
      ],
    };
  };

  await page.route("**/*.supabase.co/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== fixture) return route.abort();
    const send = (json: unknown, status = 200) =>
      route.fulfill({
        status,
        json,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "GET,POST,OPTIONS,PUT,PATCH,DELETE",
        },
      });
    if (req.method() === "OPTIONS") return send({});

    const body =
      req.method() === "POST" ? (req.postDataJSON() as unknown) : null;
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      calls.push({ path: url.pathname, body });
      if (
        url.pathname !== "/rest/v1/rpc/plan_usage" &&
        url.pathname !== "/rest/v1/rpc/get_fee_configuration"
      ) {
        unexpectedRpcs.push(url.pathname);
        return send(
          { message: `Unexpected RPC in Phase 06C.1A test: ${url.pathname}` },
          500,
        );
      }
    }

    switch (url.pathname) {
      case "/auth/v1/token": {
        const creds = body as { email?: string } | null;
        if (creds?.email) currentEmail = creds.email;
        return send({
          user: activeUser(),
          access_token: "test-access",
          refresh_token: "test-refresh",
          expires_in: 3600,
          token_type: "bearer",
        });
      }
      case "/auth/v1/user":
        userCallCount++;
        if (
          opts.authStatusAfterRevalidate &&
          userCallCount > 1 &&
          feeCallCount > 0
        ) {
          return send(
            { message: "Session expired" },
            opts.authStatusAfterRevalidate,
          );
        }
        return send(activeUser());
      case "/auth/v1/logout":
        return send({});
      case "/rest/v1/institute_memberships": {
        if (
          opts.membershipsAfterRevalidate !== undefined &&
          (feeCallCount > 0 || usageCallCount > 0)
        ) {
          return send(opts.membershipsAfterRevalidate);
        }
        if (opts.accountSwitch && currentEmail === "acct@example.com") {
          return send([{ institute_id: instB.id, role: "accountant" }]);
        }
        const list = opts.multiInstitute
          ? [
              { institute_id: instA.id, role: opts.role ?? "admin" },
              { institute_id: instB.id, role: "admin" },
            ]
          : [{ institute_id: instA.id, role: opts.role ?? "admin" }];
        return send(list);
      }
      case "/rest/v1/profiles":
        return send({
          display_name:
            currentEmail === "acct@example.com" ? "Rohan Acct" : "Anika Shah",
        });
      case "/rest/v1/institutes":
        return send(
          opts.multiInstitute || opts.accountSwitch ? [instA, instB] : [instA],
        );
      case "/storage/v1/object/sign/institute-logos/" + instA.id + "/logo.png":
      case "/storage/v1/object/sign/institute-logos/" + instB.id + "/logo.png":
        return send({ message: "Not found" }, 404);
      case "/rest/v1/rpc/plan_usage": {
        usageCallCount++;
        if (opts.usageErrorOnCall?.[usageCallCount]) {
          const err = opts.usageErrorOnCall[usageCallCount];
          return send(err.body, err.status);
        }
        const tenant = (body as { tenant?: string })?.tenant ?? instA.id;
        return send(usageFor(tenant));
      }
      case "/rest/v1/rpc/get_fee_configuration": {
        feeCallCount++;
        const tenant = (body as { p_institute_id?: string })?.p_institute_id;
        if (opts.feeErrorOnCall?.[feeCallCount]) {
          const err = opts.feeErrorOnCall[feeCallCount];
          return send(err.body, err.status);
        }
        if (opts.feeRawOnCall && feeCallCount in opts.feeRawOnCall) {
          return send(opts.feeRawOnCall[feeCallCount]);
        }
        if (opts.delayInstAMs && tenant === instA.id) {
          await new Promise((r) => setTimeout(r, opts.delayInstAMs));
        }
        return send(configFor(tenant ?? instA.id));
      }
      default:
        return send([]);
    }
  });

  return { calls, unexpectedRpcs };
}

async function signInAndOpenApp(page: Page, email = "staff@example.com") {
  await page.goto("/login/");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("valid-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
}

async function openFeesTab(page: Page) {
  const desktopNav = page.locator("aside nav");
  if (await desktopNav.isVisible()) {
    await desktopNav.getByRole("link", { name: "Fees" }).click();
  } else {
    await page
      .locator(".mobile nav")
      .getByRole("link", { name: "Fees" })
      .click();
  }
  await expect(page.getByRole("heading", { name: "Fees" })).toBeVisible();
}

function activeRulesContainer(page: Page) {
  return page
    .locator(".fi-table-wrap, .fi-mobile-rules")
    .locator("visible=true");
}

test.describe("Phase 06C.1A — Fees integration foundation", () => {
  test("makes zero financial RPC requests when NEXT_PUBLIC_FEES_ENABLED is disabled", async ({
    page,
  }) => {
    test.skip(!configured || feesEnabled, "Runs only when fees flag is off");
    const mock = await setupMock(page);
    await signInAndOpenApp(page);
    await expect(page.getByRole("link", { name: "Fees" })).toHaveCount(0);
    expect(mock.calls).toHaveLength(0);
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("renders read-only config, exact 5-step resolution order and mobile nav access", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page);
    await signInAndOpenApp(page);
    expect(mock.calls).toHaveLength(0);

    await openFeesTab(page);
    await expect(page.getByTestId("fees-foundation")).toBeVisible();
    await expect(page.getByText("Starter")).toBeVisible();
    await expect(page.getByText("32 / 250")).toBeVisible();
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
    await expect(page.getByText("Sports Kit").first()).toBeVisible();
    await expect(page.getByText("Manual (Admin confirms)")).toBeVisible();
    await expect(page.getByText("5% (3+ months)")).toBeVisible();
    await expect(page.getByText("Off · v1")).toBeVisible();
    await expect(
      page.getByText(
        "Student rule → Batch rule → Batch monthly default (tuition only) → Class rule → Class monthly default (tuition only)",
      ),
    ).toBeVisible();

    const rules = activeRulesContainer(page);
    await expect(rules.getByText("₹1,500")).toBeVisible();
    await expect(rules.getByText("Explicit ₹0")).toBeVisible();
    await expect(
      rules.getByText("Admin rule note (hidden in UI for accountants)"),
    ).toBeVisible();

    // Mobile keyboard focus & discoverability for Fees and Settings (M5).
    const mobileNav = page.locator(".mobile nav");
    if (await mobileNav.isVisible()) {
      const settingsLink = mobileNav.getByRole("link", { name: "Settings" });
      await settingsLink.focus();
      await expect(settingsLink).toBeFocused();
      await expect(settingsLink).toBeVisible();
    }

    await expect(
      page.getByRole("button", {
        name: /save|create|delete|collect|generate/i,
      }),
    ).toHaveCount(0);
    expect(mock.unexpectedRpcs).toHaveLength(0);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBe(false);
  });

  test("hides rule notes in Accountant UI (defense-in-depth only; H1 remains backend open)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page, { role: "accountant" });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(activeRulesContainer(page).getByText("₹1,500")).toBeVisible();
    await expect(
      page.getByText("operational rule notes are hidden in this view"),
    ).toBeVisible();
    await expect(
      page.getByText("Admin rule note (hidden in UI for accountants)"),
    ).toHaveCount(0);
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("distinguishes empty, expired, suspended, scheduled and future-dated states", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      emptyConfig: true,
      subStatus: "expired",
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Expired (read-only)")).toBeVisible();
    await expect(page.getByText("No billing settings saved yet")).toBeVisible();
    await expect(page.getByText("Late fees are off by default")).toBeVisible();
  });

  test("displays suspended subscription status honestly", async ({ page }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { subStatus: "suspended" });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Suspended (read-only)")).toBeVisible();
  });

  test("displays scheduled subscription status honestly", async ({ page }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { subStatus: "scheduled" });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Scheduled").first()).toBeVisible();
  });

  test("distinguishes future-dated scheduled policy and rules in Asia/Kolkata", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { futureDates: true });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(page.getByText("Latest saved late-fee policy")).toBeVisible();
    await expect(page.getByText("Scheduled · v1").first()).toBeVisible();
    await expect(page.getByText(/not yet applicable today/i)).toBeVisible();
  });

  test("clears restricted state on 42501 permission denial during refresh and fails closed on null usage", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page, {
      feeErrorOnCall: {
        2: { status: 403, body: { code: "42501", message: "Access denied" } },
      },
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText(/don’t have access/i)).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Re-verify access" }),
    ).toBeVisible();
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("fails closed when plan_usage returns ambiguous null", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { nullUsage: true });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(
      page.getByText(/Subscription access couldn’t be verified/i),
    ).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
  });

  test("fails closed on cross-tenant mismatch, invalid calendar date and unsafe bigint, then recovers", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeRawOnCall: {
        1: {
          categories: [
            {
              institute_id: instB.id,
              code: "tuition",
              name: "Foreign Tenant Leak",
              frequency: "monthly",
              is_custom: false,
              status: "active",
              archived_at: null,
            },
          ],
          billing_settings: null,
          late_fee_policy: null,
          active_rules: [],
        },
        2: {
          categories: [],
          billing_settings: null,
          late_fee_policy: null,
          active_rules: [
            {
              institute_id: instA.id,
              id: ruleA1,
              category_code: "tuition",
              scope: "batch",
              class_id: null,
              batch_id: batA,
              student_id: null,
              amount_paise: "9007199254740993",
              effective_from: "2026-02-30",
              note: null,
              status: "active",
              retired_on: null,
              version: 1,
            },
          ],
        },
      },
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(
      page.getByText(/didn’t match the selected institute/i),
    ).toBeVisible();
    await expect(page.getByText("Foreign Tenant Leak")).toHaveCount(0);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText(/failed validation/i)).toBeVisible();

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
  });

  test("ignores delayed prior-institute response when switching institutes rapidly", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page, {
      multiInstitute: true,
      delayInstAMs: 700,
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    // Switch immediately before delayed instA response returns.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByLabel("Institute").selectOption("1");
    await openFeesTab(page);
    await expect(page.getByText("Sunrise Tuition").first()).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.getByText("Sunrise Tuition").first()).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("clears state on logout, purges financial intent storage and isolates subsequent account sign-in", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page, { accountSwitch: true });
    await signInAndOpenApp(page, "staff@example.com");
    await openFeesTab(page);
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();

    await page.evaluate(() => {
      window.sessionStorage.setItem(
        "mfd.fin.intents.v1:05b8fbf5-d40b-49c1-a8c2-554dd5c4e902:af7c5a3d-3971-4a67-a430-e6315730c085",
        JSON.stringify({ schemaVersion: 1 }),
      );
      window.sessionStorage.setItem("mfd.unrelated", "stay");
    });

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login\/?$/);

    const remaining = await page.evaluate(() => ({
      intentKeys: Object.keys(window.sessionStorage).filter((k) =>
        k.startsWith("mfd.fin.intents.v1:"),
      ),
      unrelated: window.sessionStorage.getItem("mfd.unrelated"),
    }));
    expect(remaining.intentKeys).toHaveLength(0);
    expect(remaining.unrelated).toBe("stay");

    await signInAndOpenApp(page, "acct@example.com");
    await openFeesTab(page);
    await expect(page.getByText("Sunrise Tuition").first()).toBeVisible();
    await expect(page.getByText("12 / 49")).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("fails closed on plain HTTP 401 without DB code and redirects after Auth revalidation fails (H2)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeErrorOnCall: {
        2: { status: 401, body: { message: "Unauthorized" } },
      },
      authStatusAfterRevalidate: 401,
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page).toHaveURL(/\/login\/?$/);
  });

  test("fails closed on plain HTTP 403 from plan_usage without DB code and blocks stale config (H2)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page, {
      usageErrorOnCall: {
        1: { status: 403, body: { message: "Forbidden" } },
      },
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText(/don’t have access/i)).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Re-verify access" }),
    ).toBeVisible();
    // Ensure auto-revalidation does not trigger a refetch loop.
    await page.waitForTimeout(300);
    expect(
      mock.calls.filter((c) => c.path === "/rest/v1/rpc/plan_usage"),
    ).toHaveLength(1);
    expect(mock.unexpectedRpcs).toHaveLength(0);
  });

  test("blocks workspace when plain HTTP 403 triggers revalidation and membership is revoked (H2)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeErrorOnCall: {
        1: { status: 403, body: { message: "Forbidden" } },
      },
      membershipsAfterRevalidate: [],
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(
      page.getByRole("heading", { name: "Workspace unavailable" }),
    ).toBeVisible();
  });

  test("prioritizes 403 over 404 across parallel financial RPCs (A2-M01)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeErrorOnCall: {
        1: { status: 404, body: { message: "Not found" } },
      },
      usageErrorOnCall: {
        1: { status: 403, body: { message: "Forbidden" } },
      },
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText(/don’t have access/i)).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
  });

  test("prioritizes 401 over 500 across parallel financial RPCs (A2-M01)", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeErrorOnCall: {
        1: { status: 500, body: { message: "Server error" } },
      },
      usageErrorOnCall: {
        1: { status: 401, body: { message: "Unauthorized" } },
      },
      authStatusAfterRevalidate: 401,
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page).toHaveURL(/\/login\/?$/);
  });
});
