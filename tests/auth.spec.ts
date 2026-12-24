import { expect, test, type Page } from "@playwright/test";

const fixture = "https://myfeedeskfixtureonly.supabase.co";
const configured = process.env.NEXT_PUBLIC_SUPABASE_URL === fixture;
const user = {
  id: "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902",
  email: "staff@example.com",
  user_metadata: { role: "admin" },
};
const institute = {
  id: "af7c5a3d-3971-4a67-a430-e6315730c085",
  name: "Riverside Academy",
};

async function mock(page: Page) {
  const scenario = {
    role: "admin",
    refreshes: 0,
    valid: true,
    logins: 0,
    expired: false,
    institutes: 0,
    invalidFilter: false,
  };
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
    switch (url.pathname) {
      case "/auth/v1/token":
        if (url.searchParams.get("grant_type") === "refresh_token")
          scenario.refreshes++;
        else scenario.logins++;
        if (!scenario.valid)
          return send(
            { error: "invalid_grant", message: "sensitive diagnostic" },
            400,
          );
        return send({
          user,
          access_token: "test-access",
          refresh_token: "test-refresh",
          expires_in: 3600,
          token_type: "bearer",
        });
      case "/auth/v1/user":
        return scenario.expired
          ? send({ message: "invalid token" }, 401)
          : send(user);
      case "/auth/v1/logout":
        return send({});
      case "/rest/v1/institute_memberships":
        if (
          url.searchParams.get("user_id") !== "eq." + user.id ||
          url.searchParams.get("status") !== "eq.active"
        )
          scenario.invalidFilter = true;
        return send(
          scenario.role
            ? [{ role: scenario.role, institute_id: institute.id }]
            : [],
        );
      case "/rest/v1/profiles":
        return send([{ display_name: "Anika Shah" }]);
      case "/rest/v1/institutes":
        scenario.institutes++;
        return send([institute]);
      default:
        return route.abort();
    }
  });
  return scenario;
}
async function submit(page: Page) {
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill("fixture-only");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
test("private route, session restoration, verified role and sign out", async ({
  page,
  viewport,
}) => {
  const scenario = await mock(page);
  await page.goto("/app/");
  await expect(page).toHaveURL(/\/login\/$/);
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
  const desktop = viewport!.width >= 900;
  await expect(page.getByText("Payment Receipt", { exact: true })).toBeVisible({
    visible: desktop,
  });
  await expect(page.locator(".card-logo")).toBeVisible({ visible: !desktop });
  if (!configured) {
    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    ) {
      await expect(page.getByText(/Sign-in is unavailable/)).toBeVisible();
      await expect(page.getByLabel("Email address")).toBeDisabled();
      await page.getByRole("link", { name: "Try interactive demo" }).click();
      await expect(page).toHaveURL(/\/demo\/$/);
      await expect(
        page.getByText("Demo Mode", { exact: true }).first(),
      ).toBeVisible();
    }
    return;
  }
  await expect(page.getByLabel("Email address")).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  if (process.env.AUTH_SHOTS)
    await page.screenshot({
      path: process.env.AUTH_SHOTS + "/login-" + viewport!.width + ".png",
      fullPage: true,
    });
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.locator("#password")).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await submit(page);
  await expect(page.getByText(institute.name).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Classes" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("₹");
  expect(scenario.invalidFilter).toBe(false);
  if (process.env.AUTH_SHOTS)
    await page.screenshot({
      path: process.env.AUTH_SHOTS + "/app-" + viewport!.width + ".png",
      fullPage: true,
    });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  scenario.role = "accountant";
  await page.reload();
  await expect(page.getByText("Accountant").last()).toBeVisible();
  await expect(page.getByRole("link", { name: "Classes" })).toHaveCount(0);
  expect(scenario.logins).toBe(1);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\/$/);
  await page.goto("/app/");
  await expect(page).toHaveURL(/\/login\/$/);
});
if (configured)
  test("generic login error, missing membership, revoked session", async ({
    page,
  }) => {
    const scenario = await mock(page);
    scenario.valid = false;
    await page.goto("/login/");
    await submit(page);
    await expect(page.locator("form").getByRole("alert")).toContainText(
      "Unable to sign in",
    );
    await expect(page.locator("body")).not.toContainText(
      "sensitive diagnostic",
    );
    scenario.valid = true;
    scenario.role = "";
    await submit(page);
    await expect(
      page.getByRole("heading", { name: "Workspace unavailable" }),
    ).toBeVisible();
    expect(scenario.institutes).toBe(0);
    scenario.expired = true;
    await page.reload();
    await expect(page).toHaveURL(/\/login\/$/);
    await expect(page.getByLabel("Email address")).toBeEnabled();
  });

if (configured)
  test("duplicate submit protection and SDK refresh on expired storage", async ({
    page,
  }) => {
    const scenario = await mock(page);
    await page.goto("/login/");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill("fixture-only");
    await page.locator("form").evaluate((form) => {
      if (!(form instanceof HTMLFormElement))
        throw new Error("Expected login form");
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    expect(scenario.logins).toBe(1);
    await page.evaluate(() => {
      const key = "sb-myfeedeskfixtureonly-auth-token";
      const old = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(
        key,
        JSON.stringify({
          ...old,
          expires_at: Math.floor(Date.now() / 1000) - 60,
        }),
      );
    });
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    expect(scenario.refreshes).toBe(1);
    expect(scenario.logins).toBe(1);
  });
