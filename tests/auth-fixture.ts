import { expect, type Page } from "@playwright/test";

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
export { mock, submit, configured, user, institute, fixture };
