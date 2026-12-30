import { expect, test, type Page } from "@playwright/test";

const fixture = "https://myfeedeskfixtureonly.supabase.co";
const configured = process.env.NEXT_PUBLIC_SUPABASE_URL === fixture;
const feesEnabled =
  configured && process.env.NEXT_PUBLIC_FEES_ENABLED === "true";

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
  feeError?: { code: string; message: string } | null;
  feeRawOverride?: unknown;
  nullFeeConfig?: boolean;
  usageRawOverride?: unknown;
};

async function setupMock(page: Page, opts: ScenarioOpts = {}) {
  const calls: { path: string; body: unknown }[] = [];
  let feeCallCount = 0;

  const usageFor = (id: string) => {
    if (opts.usageRawOverride !== undefined) return opts.usageRawOverride;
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
    if (opts.feeRawOverride !== undefined && feeCallCount === 1) {
      return opts.feeRawOverride;
    }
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
        enabled: false,
        due_day: 10,
        grace_days: 3,
        mode: "fixed",
        amount_paise: "5000",
        max_cap_paise: 0,
        apply_on_partial_balance: true,
        effective_from: "2026-12-01",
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
          effective_from: "2026-12-01",
          note: "Confidential admin rule note",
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
    }

    switch (url.pathname) {
      case "/auth/v1/token":
        return send({
          user,
          access_token: "test-access",
          refresh_token: "test-refresh",
          expires_in: 3600,
          token_type: "bearer",
        });
      case "/auth/v1/user":
        return send(user);
      case "/auth/v1/logout":
        return send({});
      case "/rest/v1/institute_memberships": {
        const list = opts.multiInstitute
          ? [
              { institute_id: instA.id, role: opts.role ?? "admin" },
              { institute_id: instB.id, role: "admin" },
            ]
          : [{ institute_id: instA.id, role: opts.role ?? "admin" }];
        return send(list);
      }
      case "/rest/v1/profiles":
        return send({ display_name: "Anika Shah" });
      case "/rest/v1/institutes":
        return send(opts.multiInstitute ? [instA, instB] : [instA]);
      case "/storage/v1/object/sign/institute-logos/" + instA.id + "/logo.png":
      case "/storage/v1/object/sign/institute-logos/" + instB.id + "/logo.png":
        return send({ message: "Not found" }, 404);
      case "/rest/v1/rpc/plan_usage": {
        const tenant = (body as { tenant?: string })?.tenant ?? instA.id;
        return send(usageFor(tenant));
      }
      case "/rest/v1/rpc/get_fee_configuration": {
        feeCallCount++;
        if (opts.feeError && feeCallCount === 1) {
          return send(opts.feeError, 400);
        }
        const tenant = (body as { p_institute_id?: string })?.p_institute_id;
        return send(configFor(tenant ?? instA.id));
      }
      default:
        return send([]);
    }
  });

  return { calls };
}

async function signInAndOpenApp(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("Email address").fill("staff@example.com");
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

test.describe("Phase 06C.1A — Fees integration foundation", () => {
  test("makes zero financial RPC requests when NEXT_PUBLIC_FEES_ENABLED is disabled", async ({
    page,
  }) => {
    test.skip(!configured || feesEnabled, "Runs only when fees flag is off");
    const mock = await setupMock(page);
    await signInAndOpenApp(page);
    await expect(page.getByRole("link", { name: "Fees" })).toHaveCount(0);
    expect(
      mock.calls.filter((c) => c.path.includes("get_fee_configuration")),
    ).toHaveLength(0);
  });

  test("renders read-only fee configuration and subscription usage for Admin without overflow", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    const mock = await setupMock(page);
    await signInAndOpenApp(page);

    // Zero fee RPC calls before opening the Fees tab.
    expect(
      mock.calls.filter((c) => c.path.includes("get_fee_configuration")),
    ).toHaveLength(0);

    await openFeesTab(page);
    await expect(page.getByTestId("fees-foundation")).toBeVisible();
    await expect(page.getByText("Starter")).toBeVisible();
    await expect(page.getByText("32 / 250")).toBeVisible();
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
    await expect(page.getByText("Sports Kit").first()).toBeVisible();
    await expect(page.getByText("Manual (Admin confirms)")).toBeVisible();
    await expect(page.getByText("5% (3+ months)")).toBeVisible();
    await expect(page.getByText("Off · v1")).toBeVisible();
    const rulesContainer = page
      .locator(".fi-table-wrap, .fi-mobile-rules")
      .locator("visible=true");
    await expect(rulesContainer.getByText("₹1,500")).toBeVisible();
    await expect(rulesContainer.getByText("Explicit ₹0")).toBeVisible();
    await expect(
      rulesContainer.getByText("Confidential admin rule note"),
    ).toBeVisible();

    // Verify strictly read-only: zero write/mutation RPCs and zero edit buttons.
    expect(
      mock.calls.every(
        (c) =>
          c.path.endsWith("/plan_usage") ||
          c.path.endsWith("/get_fee_configuration"),
      ),
    ).toBe(true);
    await expect(
      page.getByRole("button", {
        name: /save|create|delete|collect|generate/i,
      }),
    ).toHaveCount(0);

    // Confirm no horizontal page overflow at current viewport width.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBe(false);
  });

  test("enforces Accountant read-only view and hides internal rule notes", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { role: "accountant" });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(page.getByTestId("fees-foundation")).toBeVisible();
    const rulesContainer = page
      .locator(".fi-table-wrap, .fi-mobile-rules")
      .locator("visible=true");
    await expect(rulesContainer.getByText("₹1,500")).toBeVisible();
    await expect(
      page.getByText("sensitive internal notes are hidden"),
    ).toBeVisible();
    await expect(page.getByText("Confidential admin rule note")).toHaveCount(0);
  });

  test("shows empty states and expired read-only banner accurately", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { emptyConfig: true, subStatus: "expired" });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(page.getByText("Expired (read-only)")).toBeVisible();
    await expect(page.getByText("No billing settings saved yet")).toBeVisible();
    await expect(page.getByText("Late fees are off by default")).toBeVisible();
    await expect(
      page.getByText("No fee categories configured yet"),
    ).toBeVisible();
    await expect(page.getByText("No active fee rules yet")).toBeVisible();
  });

  test("fails closed on cross-tenant mismatch and recovers on retry", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeRawOverride: {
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
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);

    await expect(
      page.getByText(/didn’t match the selected institute/i),
    ).toBeVisible();
    await expect(page.getByText("Foreign Tenant Leak")).toHaveCount(0);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
  });

  test("handles permission failure (null RPC) safely", async ({ page }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { nullFeeConfig: true });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(
      page.getByText(/Fee configuration isn’t available/i),
    ).toBeVisible();
  });

  test("rejects malformed unsafe bigint response and recovers on retry", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, {
      feeRawOverride: {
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
            effective_from: "2026-12-01",
            note: null,
            status: "active",
            retired_on: null,
            version: 1,
          },
        ],
      },
    });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText(/failed validation/i)).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
  });

  test("switches institutes cleanly without leaking prior tenant configuration", async ({
    page,
  }) => {
    test.skip(!feesEnabled, "Requires NEXT_PUBLIC_FEES_ENABLED=true build");
    await setupMock(page, { multiInstitute: true });
    await signInAndOpenApp(page);
    await openFeesTab(page);
    await expect(page.getByText("Monthly Tuition").first()).toBeVisible();
    await expect(page.getByText("32 / 250")).toBeVisible();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByLabel("Institute").selectOption("1");
    await openFeesTab(page);
    await expect(page.getByText("Sunrise Tuition").first()).toBeVisible();
    await expect(page.getByText("12 / 49")).toBeVisible();
    await expect(page.getByText("Monthly Tuition")).toHaveCount(0);
    await expect(page.getByText("Sports Kit")).toHaveCount(0);
  });
});
