import { checkedPng } from "../supabase/functions/institute-logo";
import { expect, test, type Page } from "@playwright/test";
import { mock, submit, configured, user, institute } from "./auth-fixture";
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
  const classes = page.getByRole("link", { name: "Classes" });
  if (process.env.NEXT_PUBLIC_CLASSES_ENABLED === "true")
    await expect(classes).toBeVisible();
  else await expect(classes).toHaveCount(0);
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

async function screenshot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  if (process.env.SETTINGS_SHOTS)
    await page.screenshot({
      path:
        process.env.SETTINGS_SHOTS +
        "/" +
        name +
        "-" +
        page.viewportSize()!.width +
        ".png",
      fullPage: true,
    });
}
async function openSettings(page: Page) {
  const scenario = await mock(page);
  await page.goto("/login/");
  await submit(page);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  return scenario;
}
async function panel(page: Page, name: string) {
  const back = page.getByText("All settings", { exact: true });
  if (await back.isVisible()) await back.click();
  await page.getByRole("button", { name, exact: true }).click();
}
if (configured) {
  test("settings profile, admin details, branding and live limits", async ({
    page,
    viewport,
  }) => {
    const scenario = await openSettings(page);
    const mobile = viewport!.width < 768;
    if (mobile) {
      await expect(
        page.getByRole("button", { name: "My Profile" }),
      ).toBeVisible();
      await screenshot(page, "settings");
      await panel(page, "My Profile");
    }
    await expect(page.getByText(user.email)).toBeVisible();
    await screenshot(page, mobile ? "profile" : "settings");
    await page.getByText("Edit profile").click();
    await page.getByLabel("Mobile number").fill("123");
    await page.getByText("Save changes").click();
    await expect(page.locator("input:invalid")).toHaveCount(1);
    await page.getByLabel("Mobile number").fill("9988776655");
    page.once("dialog", (d) => d.dismiss());
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByText("Save changes")).toBeVisible();
    await page.getByText("Save changes").click();
    await expect(page.getByText("Changes saved.")).toBeVisible();
    expect(scenario.profile.mobile).toBe("9988776655");
    await panel(page, "Institute Details");
    await page.getByText("Edit institute").click();
    await expect(page.getByLabel("City")).toHaveValue("Jamui");
    await page.getByLabel("City").fill("Patna");
    await page.getByText("Save changes").click();
    await expect(page.getByText("Changes saved.")).toBeVisible();
    expect(scenario.details.city).toBe("Patna");
    await panel(page, "Plan & Usage");
    await expect(page.getByText("34 / 250")).toBeVisible();
    await screenshot(page, "usage");
    await panel(page, "Branding");
    // WebKit does not expose Blob bodies via route.request().postDataBuffer().
    // Capture the exact outgoing request before Playwright intercepts it.
    await page.exposeFunction("inspectUpload", async (payload: number[]) => {
      const bytes = Buffer.from(payload);
      await checkedPng(new Blob([new Uint8Array(bytes)]).stream());
      expect(bytes.readUInt32BE(16)).toBe(512);
      expect(bytes.readUInt32BE(20)).toBe(256);
      scenario.checkedUploads++;
    });
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const request = new Request(input, init);
        if (
          new URL(request.url).pathname === "/functions/v1/institute-logo" &&
          request.method === "POST"
        ) {
          const inspect = (
            window as Window & {
              inspectUpload?: (bytes: number[]) => Promise<void>;
            }
          ).inspectUpload!;
          await inspect(
            Array.from(new Uint8Array(await request.clone().arrayBuffer())),
          );
        }
        return original(request);
      };
    });
    const input = page.locator("input[type=file]");
    await expect(input).toBeEnabled();
    await input.setInputFiles({
      name: "fake.png",
      mimeType: "image/png",
      buffer: Buffer.from("not a picture"),
    });
    await expect(page.locator(".branding [role=alert]")).toBeVisible();
    const logo = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 1024;
      c.height = 512;
      return c.toDataURL("image/jpeg").split(",")[1];
    });
    await input.setInputFiles({
      name: "logo.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from(logo, "base64"),
    });
    await page.getByText("Save logo").click();
    await expect(page.locator("header img.org-logo")).toBeVisible();
    await page.getByText("Remove logo").click();
    await page.getByText("Confirm removal").click();
    await expect(page.getByText("Logo removed.")).toBeVisible();
    expect(scenario.logoWrites).toBe(2);
    scenario.role = "accountant";
    await page.reload();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await panel(page, "Institute Details");
    await expect(
      page.getByText(/Only an institute admin can edit/),
    ).toBeVisible();
    await expect(page.getByText("Edit institute")).toHaveCount(0);
    await panel(page, "Branding");
    await expect(input).toHaveCount(0);
    await panel(page, "Security");
    page.once("dialog", (d) => d.accept());
    await page.getByText("Sign out on all devices").click();
    await expect(page).toHaveURL(/\/login\/$/);
    expect(scenario.globalLogout).toBe(true);
  });
  test("settings password requires reauthentication", async ({ page }) => {
    const scenario = await openSettings(page);
    await panel(page, "Security");
    await page.locator("#current").fill("old-fixture");
    await page.locator("#password").fill("new-fixture");
    await page.locator("#repeat").fill("new-fixture");
    scenario.valid = false;
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.locator("form [role=alert]")).toBeVisible();
    expect(scenario.updates).toBe(0);
    scenario.valid = true;
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page).toHaveURL(/\/login\/$/);
    expect(scenario.updates).toBe(1);
    expect(scenario.globalLogout).toBe(true);
  });
  test("recovery request, one-time confirmation and invalid links", async ({
    page,
  }) => {
    const scenario = await mock(page);
    await page.goto("/login/");
    scenario.deliveryError = page.viewportSize()!.width === 390;
    await page.getByText("Forgot password?").click();
    await expect(page.getByText("Send reset link")).toBeVisible();
    await screenshot(page, "forgot");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByText("Send reset link").click();
    await expect(page.getByText(/If an account matches/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Resend in/ }),
    ).toBeDisabled();
    await page.goto("/reset-password/#error=expired");
    await expect(page.getByText("Link unavailable")).toBeVisible();
    const verify = async () => {
      await page.goto("/forgot-password/");
      await page.goto("/reset-password/#token_hash=simulated");
      await page.getByText("Continue", { exact: true }).click();
      await expect(page).toHaveURL(/\/reset-password\/$/);
    };
    await verify();
    await expect(page.locator("#password")).toBeVisible();
    await screenshot(page, "reset");
    await page.locator("#password").fill("reset-fixture");
    await page.locator("#repeat").fill("different");
    await page.getByText("Reset password", { exact: true }).click();
    await expect(page.getByText(/don’t match/)).toBeVisible();
    await page.locator("#repeat").fill("reset-fixture");
    await page.getByText("Reset password", { exact: true }).click();
    await expect(page.getByText("Password updated")).toBeVisible();
    expect(scenario.globalLogout).toBe(true);
    expect(
      await page.evaluate(() => JSON.stringify(localStorage)),
    ).not.toContain("reset-access");
    await verify();
    await expect(page.getByText("Link unavailable")).toBeVisible();
    expect(scenario.updates).toBe(1);
  });
}

if (configured) {
  test("PKCE recovery crosses tabs without replacing a workspace session", async ({
    page,
    context,
  }) => {
    const scenario = await mock(page);
    await page.goto("/login/");
    await submit(page);
    await expect(
      page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    const snapshot = () =>
      page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
    const before = await snapshot();
    await page.goto("/forgot-password/");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByText("Send reset link").click();
    await expect(page.getByText(/If an account matches/)).toBeVisible();
    expect(Boolean(scenario.challenge)).toBe(true);
    const tab = await context.newPage();
    const callback = await mock(tab);
    callback.challenge = scenario.challenge;
    await tab.goto("/reset-password/?code=valid-code&next=https://example.org");
    await expect(tab.getByText("Link unavailable")).toBeVisible();
    await expect(tab).toHaveURL(/\/reset-password\/$/);
    await tab.goto("/reset-password/?code=valid-code");
    await tab.getByText("Continue", { exact: true }).click();
    await expect(tab.getByLabel("New password", { exact: true })).toBeVisible();
    await expect(tab).toHaveURL(/\/reset-password\/$/);
    expect((await snapshot()) === before).toBe(true);
    await tab.locator("#password").fill("reset-fixture");
    await tab.locator("#repeat").fill("reset-fixture");
    await tab.getByText("Reset password", { exact: true }).click();
    await expect(tab.getByText("Password updated")).toBeVisible();
    expect(callback.updates).toBe(1);
    await tab.goto("/reset-password/?code=valid-code");
    await tab.getByText("Continue", { exact: true }).click();
    await expect(tab.getByText("Link unavailable")).toBeVisible();
    expect(callback.exchanges).toBe(1);
  });
  test("PKCE rejects ambiguous callbacks and expired codes", async ({
    page,
  }) => {
    const scenario = await mock(page);
    await page.goto("/forgot-password/");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByText("Send reset link").click();
    await expect(page.getByText(/If an account matches/)).toBeVisible();
    for (const bad of [
      "?code=a&code=b",
      "?code=a#token_hash=simulated",
      "?error=expired&code=a",
      "#access_token=test",
    ]) {
      await page.goto("/reset-password/" + bad);
      await expect(page.getByText("Link unavailable")).toBeVisible();
      await expect(page).toHaveURL(/\/reset-password\/$/);
    }
    await page.goto("/reset-password/?code=expired");
    await page.getByText("Continue", { exact: true }).click();
    await expect(page.getByText("Link unavailable")).toBeVisible();
    expect(scenario.exchanges).toBe(1);
    expect(scenario.updates).toBe(0);
    await page.goto("/forgot-password/");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByText("Send reset link").click();
    await expect(page.getByText(/If an account matches/)).toBeVisible();
    await page.clock.setFixedTime(new Date(Date.now() + 61 * 60 * 1000));
    await page.goto("/reset-password/?code=valid-code");
    await page.getByText("Continue", { exact: true }).click();
    await expect(page.getByText("Link unavailable")).toBeVisible();
    expect(scenario.exchanges).toBe(1);
  });
}
