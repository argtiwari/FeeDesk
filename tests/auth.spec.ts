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
    applications: false,
    registrations: 0,
    signupEmails: [] as string[],
    resends: 0,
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
      case "/auth/v1/signup": {
        scenario.registrations++;
        const body = request.postDataJSON();
        scenario.signupEmails.push(body.email);
        expect(body.code_challenge_method).toBe("s256");
        expect(body.data.application.institute_name).toBe(institute.name);
        expect(JSON.stringify(body.data)).not.toContain("fixture-only");
        expect(url.searchParams.get("redirect_to")).toBe(
          "http://127.0.0.1:4173/register/",
        );
        return send(user);
      }
      case "/auth/v1/resend":
        scenario.resends++;
        return send({});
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
      case "/rest/v1/institute_applications":
        return send(
          scenario.applications ? [{ institute_name: institute.name }] : [],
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
    // Expire the persisted session on a page without an active Auth client.
    // Otherwise the SDK can refresh during unload as well as on the next load.
    await page.goto("/demo/");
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
    await page.goto("/app/");
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    expect(scenario.refreshes).toBe(1);
    expect(scenario.logins).toBe(1);
  });

if (configured && process.env.NEXT_PUBLIC_REGISTRATION_ENABLED === "true") {
  test("registration, verification and pending access until approval", async ({
    page,
    viewport,
  }) => {
    const scenario = await mock(page);
    scenario.role = "";
    scenario.applications = true;
    const capture = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0);
      if (process.env.AUTH_SHOTS) {
        await page.evaluate(() =>
          Promise.all(document.getAnimations().map((a) => a.finished)),
        );
        await page.screenshot({
          path:
            process.env.AUTH_SHOTS +
            "/" +
            name +
            "-" +
            viewport!.width +
            ".png",
          fullPage: true,
        });
      }
    };
    await page.goto("/login/");
    await page.getByText("Create account").click();
    await expect(page.getByText("Create your account")).toBeVisible();
    await capture("account");
    await page.getByLabel("Full name").fill("Anika Shah");
    await page.getByLabel("Mobile number").fill("123");
    await page.getByLabel("Email address").fill(user.email);
    await page.locator("#new-password").fill("fixture-only");
    await page.locator("#confirm-password").fill("mismatch");
    await page.getByText("Continue").click();
    await expect(page.locator("#mobile:invalid")).toHaveCount(1);
    await page.locator("#mobile").fill("9876543210");
    await page.getByText("Continue").click();
    await expect(page.locator("form").getByRole("alert")).toContainText(
      "do not match",
    );
    await page.locator("#confirm-password").fill("fixture-only");
    await page.getByText("Continue").click();
    await page.getByLabel("Institute name").fill(institute.name);
    await page.getByLabel("Institute type").selectOption("School");
    await page.getByLabel("State / Union Territory").selectOption("Bihar");
    await page.getByLabel("City").fill("Jamui");
    await page.getByLabel("Approximate student count").selectOption("1–49");
    await page.getByText("Back", { exact: true }).click();
    await expect(page.locator("#new-password")).toHaveValue("fixture-only");
    await page.getByText("Continue").click();
    await expect(page.getByLabel("Institute name")).toHaveValue(institute.name);
    await capture("institute");
    await page.locator("form").evaluate((form) => {
      if (!(form instanceof HTMLFormElement)) throw new Error("Expected form");
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(page.getByText(user.email)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Resend email in/ }),
    ).toBeDisabled();
    expect(scenario.registrations).toBe(1);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    ).not.toContain("fixture-only");
    await capture("verification");
    if (viewport!.width >= 900) {
      await page.setViewportSize({ width: viewport!.width, height: 600 });
      await page.evaluate(() => scrollTo(0, 0));
      await expect(page.getByText("Change email")).toBeInViewport({ ratio: 1 });
    }
    await page.getByText("Change email").click();
    const address = page.getByLabel("Email address");
    await expect(address).toBeFocused();
    await expect(address).toHaveValue(user.email);
    await expect(page.locator("#new-password")).toHaveValue("");
    await expect(page.locator("#confirm-password")).toHaveValue("");
    if (viewport!.width >= 900) {
      await page.evaluate(() => scrollTo(0, 0));
      await expect(page.getByText("Continue")).toBeInViewport({ ratio: 1 });
    }
    await page.getByText("Return to inbox instructions").click();
    await expect(
      page.getByRole("button", { name: /Resend email in/ }),
    ).toBeDisabled();
    await page.getByText("Change email").click();
    await page.locator("#new-password").fill("new-fixture-only");
    await page.locator("#confirm-password").fill("new-fixture-only");
    await page.getByText("Continue").click();
    await expect(page.locator("form").getByRole("alert")).toContainText(
      "different email",
    );
    await address.fill("corrected@example.com");
    await page.getByText("Continue").click();
    await expect(page.getByLabel("Institute name")).toHaveValue(institute.name);
    if (viewport!.width >= 900) {
      await page.evaluate(() => scrollTo(0, 0));
      await expect(page.getByText("Send verification email")).toBeInViewport({
        ratio: 1,
      });
    }
    await page.getByText("Send verification email").click();
    await expect(page.getByText("corrected@example.com")).toBeVisible();
    expect(scenario.signupEmails).toEqual([
      user.email,
      "corrected@example.com",
    ]);
    expect(scenario.resends).toBe(0);
    if (viewport!.width >= 900) await page.setViewportSize(viewport!);
    await page.goto("/register/?code=fixture-code");
    await expect(page.getByText("Awaiting approval")).toBeVisible();
    await expect(page.getByText(institute.name)).toBeVisible();
    expect(scenario.institutes).toBe(0);
    await capture("pending");
    scenario.role = "admin";
    await page.getByText("Refresh status").click();
    await expect(page.getByRole("link", { name: "Classes" })).toBeVisible();
  });
  test("expired link is scrubbed and resend is throttled", async ({ page }) => {
    const scenario = await mock(page);
    await page.goto("/register/#error=access_denied&error_code=otp_expired");
    await expect(page.locator("form").getByRole("alert")).toContainText(
      "expired",
    );
    await expect(page).toHaveURL(/\/register\/$/);
    await page.getByRole("textbox", { name: "Email address" }).fill(user.email);
    await page.getByText("Resend email").click();
    await expect(
      page.getByRole("button", { name: /Resend email in/ }),
    ).toBeDisabled();
    expect(scenario.resends).toBe(1);
  });
}
