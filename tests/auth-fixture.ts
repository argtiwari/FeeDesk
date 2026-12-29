import { createHash } from "node:crypto";
import { expect, type Page } from "@playwright/test";

const fixture = "https://myfeedeskfixtureonly.supabase.co";
const configured = process.env.NEXT_PUBLIC_SUPABASE_URL === fixture;
const user = {
  id: "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902",
  email: "staff@example.com",
  email_confirmed_at: "2026-12-01T00:00:00Z",
  user_metadata: { role: "admin" },
};
const institute = {
  id: "af7c5a3d-3971-4a67-a430-e6315730c085",
  name: "Riverside Academy",
};

async function mock(page: Page) {
  const scenario = {
    role: "admin",
    verified: false,
    challenge: "",
    exchanges: 0,
    deliveryError: false,
    updates: 0,
    globalLogout: false,
    logoWrites: 0,
    checkedUploads: 0,
    profile: { display_name: "Anika Shah", mobile: "9876543210" },
    details: {
      ...institute,
      institute_type: "Sports Academy",
      region: "Bihar",
      city: "Jamui",
    },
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
          "access-control-allow-methods": "GET,POST,OPTIONS,PUT,PATCH,DELETE",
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
      case "/auth/v1/recover":
        expect(url.searchParams.get("redirect_to")).toBe(
          "http://127.0.0.1:4173/reset-password/",
        );
        scenario.challenge = request.postDataJSON().code_challenge;
        expect(request.postDataJSON().code_challenge_method).toBe("s256");
        return scenario.deliveryError
          ? send({ message: "private delivery error" }, 500)
          : send({});
      case "/auth/v1/verify":
        if (
          scenario.verified ||
          request.postDataJSON().token_hash !== "simulated" ||
          request.postDataJSON().type !== "recovery"
        )
          return send({ message: "expired" }, 403);
        scenario.verified = true;
        return send({
          user,
          access_token: "reset-access",
          refresh_token: "reset-refresh",
          expires_in: 3600,
          token_type: "bearer",
        });
      case "/auth/v1/token":
        if (
          url.searchParams.get("grant_type") === "pkce" &&
          scenario.challenge
        ) {
          scenario.exchanges++;
          const body = request.postDataJSON();
          const matches =
            createHash("sha256")
              .update(body.code_verifier)
              .digest("base64url") === scenario.challenge;
          if (!matches || body.auth_code !== "valid-code" || scenario.verified)
            return send({ message: "invalid" }, 400);
          scenario.verified = true;
          return send({
            user,
            access_token: "reset-access",
            refresh_token: "reset-refresh",
            expires_in: 3600,
            token_type: "bearer",
          });
        }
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
        if (request.method() === "PUT") {
          scenario.updates++;
          expect(request.postDataJSON().password).toBeTruthy();
        }
        return scenario.expired
          ? send({ message: "invalid token" }, 401)
          : send(user);
      case "/auth/v1/logout":
        if (url.searchParams.get("scope") === "global")
          scenario.globalLogout = true;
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
        if (request.method() === "PATCH") {
          expect(url.searchParams.get("id")).toBe("eq." + user.id);
          Object.assign(scenario.profile, request.postDataJSON());
        }
        return send(
          url.searchParams.get("select") === "display_name"
            ? [scenario.profile]
            : scenario.profile,
        );
      case "/rest/v1/rpc/plan_usage":
        expect(request.postDataJSON().tenant).toBe(institute.id);
        return send({
          plan: "starter",
          status: "active",
          interval: "yearly",
          expires: "2027-10-22T20:00:00Z",
          students: 34,
          student_limit: 250,
          admins: 1,
          admin_limit: 1,
          accountants: 0,
          accountant_limit: 1,
        });
      case "/functions/v1/institute-logo":
        expect(url.searchParams.get("tenant")).toBe(institute.id);
        if (request.method() === "POST") {
          expect(request.headers()["content-type"]).toBe("image/png");
          expect(scenario.checkedUploads).toBe(1);
        }
        scenario.logoWrites++;
        return send({ ok: true });
      case "/storage/v1/object/institute-logos/" + institute.id + "/logo.png":
        return send({ message: "Object not found" }, 404);
      case "/rest/v1/institutes":
        scenario.institutes++;
        if (request.method() === "PATCH")
          Object.assign(scenario.details, request.postDataJSON());
        return send(
          url.searchParams.get("select") === "id,name"
            ? [institute]
            : scenario.details,
        );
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
export { mock, submit, configured, user, institute, fixture };
