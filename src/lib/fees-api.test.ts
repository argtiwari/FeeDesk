import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RequestKeyManager,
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
  ) => { data: unknown; error: unknown },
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

  it("normalizes database and PostgREST errors safely", () => {
    expect(mapFeeDbError({ code: "PGRST202" }).kind).toBe("missing_migration");
    expect(mapFeeDbError({ code: "42P01" }).kind).toBe("missing_migration");
    expect(mapFeeDbError({ code: "42501" }).kind).toBe("permission_denied");
    expect(mapFeeDbError({ code: "40001" }).kind).toBe("stale_preview");
    expect(mapFeeDbError({ code: "55P03" }).kind).toBe("conflict");
    expect(mapFeeDbError({ code: "23514" }).kind).toBe("validation");
    expect(mapFeeDbError({ code: "P0002" }).kind).toBe("not_found");
    expect(mapFeeDbError({ message: "Failed to fetch" }).kind).toBe("network");
    expect(mapFeeDbError("unexpected").kind).toBe("unknown");
  });

  it("manages request keys safely per (institute, operation, payload)", () => {
    const k1 = createRequestKey();
    expect(isValidRequestKey(k1)).toBe(true);
    expect(isValidRequestKey("short")).toBe(false);
    expect(isValidRequestKey("has space inside")).toBe(false);

    const mgr = new RequestKeyManager();
    const a = mgr.acquire(instA, "upsert_fee_rule", "hash-1");
    expect(mgr.acquire(instA, "upsert_fee_rule", "hash-1")).toBe(a);
    // Different payload, operation, or tenant issues a brand new key.
    const b = mgr.acquire(instA, "upsert_fee_rule", "hash-2");
    expect(b).not.toBe(a);
    const c = mgr.acquire(instB, "upsert_fee_rule", "hash-2");
    expect(c).not.toBe(b);
    mgr.clear();
    expect(mgr.current()).toBeNull();
    expect(mgr.acquire(instB, "upsert_fee_rule", "hash-2")).not.toBe(c);
  });

  it("validates plan_usage strictly and handles bigint string counts", () => {
    const ok = validatePlanUsage(validUsage);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.students).toBe(32);
      expect(ok.data.student_limit).toBe(250);
    }

    expect(validatePlanUsage(null)).toMatchObject({
      ok: false,
      error: { kind: "permission_denied" },
    });
    expect(validatePlanUsage("bad")).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });
    expect(
      validatePlanUsage({ ...validUsage, plan: "enterprise" }),
    ).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });
    expect(
      validatePlanUsage({ ...validUsage, students: "9007199254740992" }),
    ).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });
  });

  it("validates get_fee_configuration and fails closed on tenant mismatch or malformed data", () => {
    const ok = validateFeeConfiguration(validConfig, instA);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.billing_settings?.version).toBe(2);
      expect(ok.data.late_fee_policy?.amount_paise).toBe(5000);
      expect(ok.data.active_rules[0].amount_paise).toBe(150000);
    }

    // Empty newly-provisioned institute
    const empty = validateFeeConfiguration(
      {
        categories: [],
        billing_settings: null,
        late_fee_policy: null,
        active_rules: [],
      },
      instA,
    );
    expect(empty.ok).toBe(true);

    // Null response (unauthorized / suspended / foreign)
    expect(validateFeeConfiguration(null, instA)).toMatchObject({
      ok: false,
      error: { kind: "permission_denied" },
    });

    // Cross-tenant row leaks must be discarded immediately
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          categories: [{ ...validConfig.categories[0], institute_id: instB }],
        },
        instA,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "tenant_mismatch" },
    });
    expect(
      validateFeeConfiguration(
        {
          ...validConfig,
          active_rules: [
            { ...validConfig.active_rules[0], institute_id: instB },
          ],
        },
        instA,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "tenant_mismatch" },
    });

    // Unsafe bigint / float amount_paise rejected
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
    ).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });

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
    ).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });

    // Missing billing_settings key (undefined instead of null) rejected
    expect(
      validateFeeConfiguration(
        {
          categories: [],
          late_fee_policy: null,
          active_rules: [],
        },
        instA,
      ),
    ).toMatchObject({
      ok: false,
      error: { kind: "malformed_response" },
    });
  });

  it("calls plan_usage with tenant and get_fee_configuration with p_institute_id only", async () => {
    const client = makeClient((fn, args) => {
      if (fn === "plan_usage") {
        expect(args).toEqual({ tenant: instA });
        return { data: validUsage, error: null };
      }
      if (fn === "get_fee_configuration") {
        expect(args).toEqual({ p_institute_id: instA });
        return { data: validConfig, error: null };
      }
      throw new Error(`Unexpected RPC call: ${fn}`);
    });

    const controller = new AbortController();
    const res = await fetchFeesFoundation(client.db, instA, controller.signal);
    expect(res.ok).toBe(true);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(client.rpc).toHaveBeenCalledWith("plan_usage", { tenant: instA });
    expect(client.rpc).toHaveBeenCalledWith("get_fee_configuration", {
      p_institute_id: instA,
    });
  });

  it("keeps fee configuration readable even if plan_usage fails independently", async () => {
    const client = makeClient((fn) => {
      if (fn === "plan_usage") {
        return { data: null, error: { code: "PGRST202" } };
      }
      return { data: validConfig, error: null };
    });

    const res = await fetchFeesFoundation(
      client.db,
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
});
