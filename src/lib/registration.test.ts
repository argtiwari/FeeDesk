import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
const url = "https://fixture.supabase.co";
const key = "sb_publishable_fixture";
it.each([
  [undefined, url, key, false],
  ["false", url, key, false],
  ["true", "", key, false],
  ["true", url, undefined, false],
  ["true", "http://untrusted.invalid", key, false],
  ["true", url, "invalid", false],
  ["true", url, key, true],
] as const)(
  "registration configuration %s %s %s",
  async (flag, project, publishable, enabled) => {
    vi.stubEnv("NEXT_PUBLIC_REGISTRATION_ENABLED", flag);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", project);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", publishable);
    expect((await import("./registration")).registrationEnabled).toBe(enabled);
  },
);
