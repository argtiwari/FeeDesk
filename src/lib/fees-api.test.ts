import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FinancialIntentManager,
  callFeeRpc,
  createRequestKey,
  fetchFeeConfiguration,
  fetchFeesFoundation,
  fetchPlanUsage,
  isValidRequestKey,
  mapFeeDbError,
  validateFeeConfiguration,
  validatePlanUsage,
} from "./fees-api";

const instA = "af7c5a3d-3971-4a67-a430-e6315730c085";
const instB = "b99c5a3d-3971-4a67-a430-e6315730c099";
const clsId = "22222222-2222-2222-2222-222222222222";
const batId = "33333333-3333-3333-3333-333333333333";
const polId = "44444444-4444-4444-4444-444444444444";
const ruleId = "55555555-5555-5555-5555-555555555555";

const validUsage = {
  plan: "starter",
  interval: "monthly",
  expires: "2027-01-31T18:29:59Z",
  status: "active",
  students: "32",
  admins: 1,
  accountants: 1,
  student_limit: 250,
  admin_limit: 1,
  accountant_limit: 1,
};

const validConfig = {
  categories: [
    {
      institute_id: instA,
      code: "tuition",
      name: "Monthly Tuition",
      frequency: "monthly",
      is_custom: false,
      status: "active",
      archived_at: null,
    },
  ],
  billing_settings: {
    institute_id: instA,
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
    institute_id: instA,
    id: polId,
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
      institute_id: instA,
      id: ruleId,
      category_code: "tuition",
      scope: "batch",
      class_id: null,
      batch_id: batId,
      student_id: null,
      amount_paise: "150000",
      effective_from: "2026-12-01",
      note: "Winter batch rate",
      status: "active",
      retired_on: null,
      version: 1,
    },
  ],
};

function makeClient(
  handler: (
    fn: string,
    args: Record<string, unknown>,
  ) => { data: unknown; error: unknown; status?: number },
) {
  const rpc = vi.fn((fn: string, args: Record<string, unknown>) => ({
    abortSignal: () => Promise.resolve(handler(fn, args)),
  }));
  return { rpc, db: { rpc } as unknown as SupabaseClient };
}

describe("fees-api (Phase 06C.1A read-only foundation)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("enables feesEnabled strictly when NEXT_PUBLIC_FEES_ENABLED is 'true'", async () => {
    for (const [val, expected] of [
      ["", false],
      ["false", false],
      ["TRUE", false],
      ["1", false],
      ["true", true],
    ] as const) {
      vi.stubEnv("NEXT_PUBLIC_FEES_ENABLED", val);
      vi.resetModules();
      const mod = await import("./fees-api");
      expect(mod.feesEnabled).toBe(expected);
    }
  });

  it("normalizes database, auth, HTTP status and network errors safely", () => {
    expect(mapFeeDbError({ code: "PGRST202" }).kind).toBe("missing_migration");
    expect(mapFeeDbError({ code: "42P01" }).kind).toBe("missing_migration");
    expect(mapFeeDbError({ code: "PGRST301" }).kind).toBe("auth_invalid");
    expect(mapFeeDbError({ code: "PGRST303" }).kind).toBe("auth_invalid");
    expect(mapFeeDbError({ status: 401, message: "JWT expired" }).kind).toBe(
      "auth_invalid",
    );
    expect(mapFeeDbError({ code: "42501" }).kind).toBe("permission_denied");
    expect(mapFeeDbError({ status: 403 }).kind).toBe("permission_denied");
    expect(mapFeeDbError({ code: "40001" }).kind).toBe("stale_preview");
    expect(mapFeeDbError({ code: "55P03" }).kind).toBe("conflict");
    expect(mapFeeDbError({ code: "23514" }).kind).toBe("validation");
    expect(mapFeeDbError({ code: "P0002" }).kind).toBe("not_found");
    expect(mapFeeDbError({ message: "Failed to fetch" }).kind).toBe("network");
    expect(mapFeeDbError("unexpected").kind).toBe("unknown");
  });

  it("re-exports hardened FinancialIntentManager and request-key helpers", async () => {
    const k1 = createRequestKey();
    expect(isValidRequestKey(k1)).toBe(true);
    expect(isValidRequestKey("short")).toBe(false);
    expect(isValidRequestKey("has space inside")).toBe(false);

    // Without active session or persistent storage, acquire fails closed (A22-H03 / A2-H06).
    const mgr = new FinancialIntentManager({ storage: null });
    const acq = await mgr.acquire(
      {
        actorId: "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902",
        instituteId: instA,
        operation: "upsert_fee_rule",
        intentKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      },
      { p_institute_id: instA, amount_paise: 100000 },
    );
    expect(acq.ok).toBe(false);
    if (!acq.ok) {
      expect(["no_active_session", "storage_unavailable"]).toContain(
        acq.reason,
      );
    }
  });

  it("prioritizes auth_invalid > permission_denied > other errors across parallel RPCs (A2-M01)", async () => {
    // Config 404 + usage 403 -> permission_denied (403)
    const c404u403 = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: { message: "Forbidden" }, status: 403 }
        : { data: null, error: { message: "Not found" }, status: 404 },
    );
    expect(
      await fetchFeesFoundation(
        c404u403.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "permission_denied", httpStatus: 403 },
    });

    // Config 500 + usage 401 -> auth_invalid (401)
    const c500u401 = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: { message: "Unauthorized" }, status: 401 }
        : { data: null, error: { message: "Server error" }, status: 500 },
    );
    expect(
      await fetchFeesFoundation(
        c500u401.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "auth_invalid", httpStatus: 401 },
    });
  });

  it("preserves top-level HTTP 401/403 status even without DB error codes (H2)", async () => {
    const plain401 = makeClient(() => ({
      data: null,
      error: { message: "Unauthorized" },
      status: 401,
    }));
    expect(
      await callFeeRpc(
        plain401.db,
        "get_fee_configuration",
        { p_institute_id: instA },
        new AbortController().signal,
      ),
    ).toMatchObject({ error: { kind: "auth_invalid", httpStatus: 401 } });

    const empty401 = makeClient(() => ({
      data: null,
      error: null,
      status: 401,
    }));
    expect(
      await fetchFeeConfiguration(
        empty401.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "auth_invalid", httpStatus: 401 },
    });

    const plain403 = makeClient(() => ({
      data: null,
      error: { message: "Forbidden" },
      status: 403,
    }));
    expect(
      await fetchPlanUsage(plain403.db, instA, new AbortController().signal),
    ).toMatchObject({
      ok: false,
      error: { kind: "permission_denied", httpStatus: 403 },
    });

    // Spoofed/misleading text with HTTP 401 must still fail closed as auth_invalid.
    expect(
      mapFeeDbError({ message: "Could not find the function" }, 401),
    ).toMatchObject({ kind: "auth_invalid", httpStatus: 401 });

    // fetchFeesFoundation discards config when plan_usage fails with plain HTTP 403.
    const partial403 = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: {}, status: 403 }
        : { data: validConfig, error: null, status: 200 },
    );
    expect(
      await fetchFeesFoundation(
        partial403.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "permission_denied", httpStatus: 403 },
    });

    // fetchFeesFoundation preserves expired-subscription read-only access on HTTP 200.
    const expiredOk = makeClient((fn) =>
      fn === "plan_usage"
        ? {
            data: { ...validUsage, status: "expired" },
            error: null,
            status: 200,
          }
        : { data: validConfig, error: null, status: 200 },
    );
    const expRes = await fetchFeesFoundation(
      expiredOk.db,
      instA,
      new AbortController().signal,
    );
    expect(expRes.ok).toBe(true);
    if (expRes.ok) {
      expect(expRes.data.usage?.status).toBe("expired");
    }

    // 22023 flags idempotency conflicts separately from explicit non-idempotency errors.
    expect(
      mapFeeDbError({
        code: "22023",
        message: "Idempotency key reused with conflicting payload",
      }).idempotencyConflict,
    ).toBe(true);
    // Code-only 22023 leaves idempotencyConflict undefined so callers fail closed.
    expect(
      mapFeeDbError({ code: "22023" }, 400).idempotencyConflict,
    ).toBeUndefined();
    expect(
      mapFeeDbError({ code: "22023", message: "Invalid amount" }, 400)
        .idempotencyConflict,
    ).toBe(false);
    // Misleading HTTP 502 body never maps to missing_migration or stale_preview.
    expect(
      mapFeeDbError(
        { code: "PGRST202", message: "Could not find the function" },
        502,
      ),
    ).toMatchObject({ kind: "network", httpStatus: 502 });
  });

  it("validates plan_usage cross-field term rules matching 000200 consistent_term", () => {
    const okPaid = validatePlanUsage(validUsage);
    expect(okPaid.ok).toBe(true);
    if (okPaid.ok) {
      expect(okPaid.data.students).toBe(32);
      expect(okPaid.data.student_limit).toBe(250);
    }

    // Legitimate free, expired, suspended and scheduled states must pass.
    expect(
      validatePlanUsage({
        ...validUsage,
        plan: "free",
        interval: "free",
        expires: null,
        status: "active",
        student_limit: 49,
      }).ok,
    ).toBe(true);
    expect(validatePlanUsage({ ...validUsage, status: "expired" }).ok).toBe(
      true,
    );
    expect(validatePlanUsage({ ...validUsage, status: "suspended" }).ok).toBe(
      true,
    );
    expect(validatePlanUsage({ ...validUsage, status: "scheduled" }).ok).toBe(
      true,
    );

    // Null / invalid / inconsistent cross-field combos MUST fail.
    expect(validatePlanUsage(null)).toMatchObject({
      ok: false,
      error: { kind: "permission_denied" },
    });
    expect(validatePlanUsage("bad")).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });
    expect(
      validatePlanUsage({ ...validUsage, plan: "free", interval: "monthly" }),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validatePlanUsage({
        ...validUsage,
        plan: "free",
        interval: "free",
        expires: null,
        status: "expired",
      }),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validatePlanUsage({ ...validUsage, plan: "starter", expires: null }),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validatePlanUsage({ ...validUsage, expires: "2026-02-30T00:00:00Z" }),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validatePlanUsage({ ...validUsage, students: "9007199254740992" }),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
  });

  it("validates get_fee_configuration dates, status consistency and tenant isolation", () => {
    expect(validateFeeConfiguration(validConfig, instA).ok).toBe(true);

    // Empty newly-provisioned institute
    expect(
      validateFeeConfiguration(
        {
          categories: [],
          billing_settings: null,
          late_fee_policy: null,
          active_rules: [],
        },
        instA,
      ).ok,
    ).toBe(true);

    // Valid retired rule with retired_on >= effective_from
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              status: "retired",
              retired_on: "2026-12-15",
            },
          ],
        },
        instA,
      ).ok,
    ).toBe(true);

    // Cross-tenant leaks fail closed
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          categories: [{ ...validConfig.categories[0], institute_id: instB }],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "tenant_mismatch" } });

    // Invalid calendar date rejected
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          late_fee_policy: {
            ...validConfig.late_fee_policy,
            effective_from: "2026-02-30",
          },
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });

    // Category archived/archived_at inconsistency rejected
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          categories: [
            {
              ...validConfig.categories[0],
              status: "archived",
              archived_at: null,
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });

    // Rule retirement inconsistencies rejected
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              status: "retired",
              retired_on: null,
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              status: "active",
              retired_on: "2026-12-10",
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              status: "retired",
              retired_on: "2026-11-30",
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });

    // Inconsistent scope/target FK combo rejected
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              scope: "batch",
              class_id: clsId,
              batch_id: batId,
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });

    // Unsafe bigint rejected
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            {
              ...validConfig.active_rules[0],
              amount_paise: "9007199254740993",
            },
          ],
        },
        instA,
      ),
    ).toMatchObject({ ok: false, error: { kind: "malformed_response" } });
  });

  it("fails closed when plan_usage returns null or auth error, while preserving config if plan_usage migration is missing", async () => {
    const nullUsage = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: null }
        : { data: validConfig, error: null },
    );
    expect(
      await fetchFeesFoundation(
        nullUsage.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, error: { kind: "permission_denied" } });

    const authErr = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: { code: "PGRST301", status: 401 } }
        : { data: validConfig, error: null },
    );
    expect(
      await fetchFeesFoundation(
        authErr.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, error: { kind: "auth_invalid" } });

    const missingUsage = makeClient((fn) =>
      fn === "plan_usage"
        ? { data: null, error: { code: "PGRST202" } }
        : { data: validConfig, error: null },
    );
    const res = await fetchFeesFoundation(
      missingUsage.db,
      instA,
      new AbortController().signal,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.usage).toBeNull();
      expect(res.data.usageError?.kind).toBe("missing_migration");
      expect(res.data.config.categories).toHaveLength(1);
    }
  });

  it("calls plan_usage with tenant and get_fee_configuration with p_institute_id", async () => {
    const client = makeClient((fn, args) => {
      if (fn === "plan_usage") return { data: validUsage, error: null };
      if (fn === "get_fee_configuration")
        return { data: validConfig, error: null };
      throw new Error(`Unexpected RPC call: ${fn} ${JSON.stringify(args)}`);
    });
    const res = await fetchFeesFoundation(
      client.db,
      instA,
      new AbortController().signal,
    );
    expect(res.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith("plan_usage", { tenant: instA });
    expect(client.rpc).toHaveBeenCalledWith("get_fee_configuration", {
      p_institute_id: instA,
    });
  });

  it("surfaces errors from direct fetchPlanUsage and fetchFeeConfiguration calls", async () => {
    const errClient = makeClient(() => ({
      data: null,
      error: { code: "42501", message: "Access denied" },
    }));
    expect(
      await fetchPlanUsage(errClient.db, instA, new AbortController().signal),
    ).toMatchObject({ ok: false, error: { kind: "permission_denied" } });
    expect(
      await fetchFeeConfiguration(
        errClient.db,
        instA,
        new AbortController().signal,
      ),
    ).toMatchObject({ ok: false, error: { kind: "permission_denied" } });
  });

  it("A23-M01: withholds config on conflicting read auth evidence without destructive logout kinds", async () => {
    for (const [status, code, expectedKind] of [
      [502, "42501", "network"],
      [500, "PGRST301", "unknown"],
      [429, "42501", "unknown"],
    ] as const) {
      const conflict = makeClient((fn) =>
        fn === "plan_usage"
          ? { data: null, error: { code, message: "Gateway mismatch" }, status }
          : { data: validConfig, error: null, status: 200 },
      );
      const res = await fetchFeesFoundation(
        conflict.db,
        instA,
        new AbortController().signal,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        // Must NOT return config for display, and must NOT falsely classify as auth_invalid/permission_denied logout trigger.
        expect(res.error.kind).toBe(expectedKind);
        expect(res.error.authConflict).toBe(true);
        expect(res.error.httpStatus).toBe(status);
        expect(res.error.code).toBe(code);
      }
    }

    // Explicit HTTP 401 and 403 still fail closed with auth_invalid / permission_denied.
    for (const [status, expectedKind] of [
      [401, "auth_invalid"],
      [403, "permission_denied"],
    ] as const) {
      const denied = makeClient((fn) =>
        fn === "plan_usage"
          ? { data: null, error: {}, status }
          : { data: validConfig, error: null, status: 200 },
      );
      expect(
        await fetchFeesFoundation(
          denied.db,
          instA,
          new AbortController().signal,
        ),
      ).toMatchObject({
        ok: false,
        error: { kind: expectedKind, httpStatus: status },
      });
    }

    // Ordinary temporary non-authorization failures still allow read-only config display with usageError.
    for (const [status, code] of [
      [502, undefined],
      [500, undefined],
      [429, undefined],
    ] as const) {
      const temp = makeClient((fn) =>
        fn === "plan_usage"
          ? {
              data: null,
              error: code ? { code } : { message: "Temporary outage" },
              status,
            }
          : { data: validConfig, error: null, status: 200 },
      );
      const res = await fetchFeesFoundation(
        temp.db,
        instA,
        new AbortController().signal,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.usage).toBeNull();
        expect(res.data.usageError?.httpStatus).toBe(status);
        expect(res.data.usageError?.authConflict).toBeUndefined();
      }
    }
  });
});
