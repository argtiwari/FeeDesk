import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  __resetLiveAttemptsForReloadTest,
  activateFinancialSession,
  canonicalizePayload,
  classifyIntentError,
  clearAllPersistedFinancialIntents,
  createRequestKey,
  fingerprintPayload,
  freezeSubmissionPayload,
  getCrossTabCoordinationMode,
  getFinancialSessionState,
  invalidateFinancialSession,
  isValidOpaqueIntentKey,
  isValidRequestKey,
  runWithCrossTabLock,
  validateFinancialPayload,
  type FinancialIntentScope,
  type StorageLike,
} from "./request-keys";
import { mapFeeDbError } from "./fees-api";

const actorA = "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902";
const actorB = "99b8fbf5-d40b-49c1-a8c2-554dd5c4e999";
const instA = "af7c5a3d-3971-4a67-a430-e6315730c085";
const instB = "b99c5a3d-3971-4a67-a430-e6315730c099";
const stuA = "11111111-1111-1111-1111-111111111111";
const payA = "22222222-2222-2222-2222-222222222222";

function createMemoryStorage(): StorageLike & {
  dump(): Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function makeScope(
  overrides: Partial<FinancialIntentScope> = {},
): FinancialIntentScope {
  return {
    actorId: actorA,
    instituteId: instA,
    operation: "collect_payment",
    intentKey: "pay-slot-1",
    ...overrides,
  };
}

function makePaymentPayload(overrides: Record<string, unknown> = {}) {
  return {
    p_institute_id: instA,
    p_student_id: stuA,
    p_splits: [{ method: "upi", amount_paise: 150000 }],
    p_expected_preview_hash: "preview-hash-001",
    p_confirm: true,
    ...overrides,
  };
}

describe("request-keys (Step A2.1 hardened M4 financial intent lifecycle)", () => {
  beforeEach(() => {
    invalidateFinancialSession(null);
    activateFinancialSession(actorA);
    vi.unstubAllGlobals();
  });

  it("matches all 16 SQL financial idempotency operations and validates key format", () => {
    expect(FINANCIAL_OPERATIONS).toHaveLength(16);
    expect(isValidRequestKey(createRequestKey())).toBe(true);
    expect(isValidRequestKey("short")).toBe(false);
    expect(isValidRequestKey("has space inside")).toBe(false);
    expect(isValidRequestKey("a".repeat(129))).toBe(false);
    expect(isValidRequestKey("a".repeat(128))).toBe(true);
  });

  it("A2-M03: enforces opaque non-PII intent keys (blocks phones, emails, spaces)", () => {
    expect(isValidOpaqueIntentKey("pay-slot-1")).toBe(true);
    expect(isValidOpaqueIntentKey(stuA)).toBe(true);
    expect(isValidOpaqueIntentKey("9876543210")).toBe(false);
    expect(isValidOpaqueIntentKey("m9876543210")).toBe(false);
    expect(isValidOpaqueIntentKey("parent@example.com")).toBe(false);
    expect(isValidOpaqueIntentKey("Aarav Singh")).toBe(false);
    expect(isValidOpaqueIntentKey("UPPER")).toBe(false);
  });

  it("A2-M02: rejects unsafe integers, sparse arrays, non-plain objects, bad *_paise and contract mismatches", () => {
    expect(() =>
      canonicalizePayload({ bad: Number.MAX_SAFE_INTEGER + 1 }),
    ).toThrow(/Unsafe integers/);
    const sparse = [1, , 3];
    expect(() => canonicalizePayload(sparse)).toThrow(/Sparse arrays/);
    expect(() => canonicalizePayload({ d: new Date() })).toThrow(
      /plain objects/,
    );
    expect(() => canonicalizePayload({ bad: Number.NaN })).toThrow();
    expect(() => canonicalizePayload({ bad: 10n })).toThrow();
    expect(() => freezeSubmissionPayload({ amount_paise: "150000" })).toThrow(
      /non-negative safe integer/,
    );
    expect(() => freezeSubmissionPayload({ amount_paise: -1 })).toThrow(
      /non-negative safe integer/,
    );

    // Institute mismatch rejected
    expect(
      validateFinancialPayload("collect_payment", instA, {
        ...makePaymentPayload(),
        p_institute_id: instB,
      }).ok,
    ).toBe(false);

    // Automatic fee generation rejected by public contract check
    expect(
      validateFinancialPayload("execute_monthly_fee_generation", instA, {
        p_institute_id: instA,
        p_period_month: "2026-12",
        p_expected_preview_hash: "h",
        p_mode: "automatic",
        p_confirm: true,
      }).ok,
    ).toBe(false);

    // Valid manual generation passes
    expect(
      validateFinancialPayload("execute_monthly_fee_generation", instA, {
        p_institute_id: instA,
        p_period_month: "2026-12",
        p_expected_preview_hash: "h",
        p_mode: "manual",
        p_confirm: true,
      }).ok,
    ).toBe(true);

    // Reversal requires p_confirm: true and safe version >= 1
    expect(
      validateFinancialPayload("reverse_payment", instA, {
        p_institute_id: instA,
        p_payment_id: payA,
        p_expected_version: 1,
        p_confirm: false,
      }).ok,
    ).toBe(false);
  });

  it("A2-H01: stale completion/failure callbacks cannot mutate newer intents or attempts", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makePaymentPayload();

    // Intent #1, Attempt #1 -> marked uncertain (simulating network drop)
    const acq1 = await mgr.acquire(scope, payload);
    expect(acq1.ok).toBe(true);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;
    const unc = mgr.markUncertain(att1.token, { kind: "network" });
    expect(unc.ok).toBe(true);

    // Attempt #2 on the SAME intent (same requestKey, NEW attemptId)
    const att2 = await mgr.beginAttempt(scope, payload);
    expect(att2.ok).toBe(true);
    if (!att2.ok) return;
    expect(att2.token.requestKey).toBe(att1.token.requestKey);
    expect(att2.token.attemptId).not.toBe(att1.token.attemptId);

    // Old Attempt #1 callback arrives late -> MUST be rejected cleanly!
    expect(mgr.markCommitted(att1.token)).toMatchObject({
      ok: false,
      reason: "stale_token",
    });
    expect(
      mgr.markDefinitiveFailure(att1.token, mapFeeDbError({ code: "23514" })),
    ).toMatchObject({ ok: false, reason: "stale_token" });
    expect(mgr.get(scope)?.attemptId).toBe(att2.token.attemptId);

    // Attempt #2 succeeds -> clears intent
    expect(mgr.markCommitted(att2.token).ok).toBe(true);
    expect(mgr.get(scope)).toBeNull();

    // Now Intent #2 created on same slot -> old Intent #1 token MUST NOT clear Intent #2!
    const acq2 = await mgr.acquire(scope, payload);
    expect(acq2.ok).toBe(true);
    const att3 = await mgr.beginAttempt(scope, payload);
    expect(att3.ok).toBe(true);
    if (!att3.ok) return;
    expect(att3.token.intentId).not.toBe(att1.token.intentId);
    expect(mgr.markCommitted(att1.token)).toMatchObject({
      ok: false,
      reason: "stale_token",
    });
    expect(mgr.get(scope)?.intentId).toBe(att3.token.intentId);
  });

  it("A2-H02: nested payload mutation during async hashing cannot alter frozen snapshot or hash", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const mutable = makePaymentPayload({
      p_splits: [{ method: "cash", amount_paise: 100000 }],
    });

    const originalSubtle = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const spy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        // Mutate nested array/object WHILE hashing is in flight!
        (
          mutable.p_splits as { method: string; amount_paise: number }[]
        )[0].amount_paise = 999999;
        return originalSubtle(alg, data);
      });

    const acq = await mgr.acquire(scope, mutable);
    spy.mockRestore();

    expect(acq.ok).toBe(true);
    if (!acq.ok) return;
    expect(
      (acq.snapshot as { p_splits: { amount_paise: number }[] }).p_splits[0]
        .amount_paise,
    ).toBe(100000);
    expect(Object.isFrozen(acq.snapshot)).toBe(true);
    expect(
      Object.isFrozen((acq.snapshot as { p_splits: unknown[] }).p_splits[0]),
    ).toBe(true);

    const expectedHash = await fingerprintPayload(
      "collect_payment",
      makePaymentPayload({
        p_splits: [{ method: "cash", amount_paise: 100000 }],
      }),
    );
    expect(acq.intent.payloadHash).toBe(expectedHash);

    // Attempting beginAttempt with the mutated object MUST fail payload_conflict.
    expect(await mgr.beginAttempt(scope, mutable)).toMatchObject({
      ok: false,
      reason: "payload_conflict",
    });
  });

  it("A2-H03: subsequent 401/403/40001/22023/404/missing_migration NEVER erase prior uncertainty (simulated commit-loss)", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makePaymentPayload();

    await mgr.acquire(scope, payload);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    // Simulated commit loss (client state machine test, NOT live DB commit loss):
    mgr.markUncertain(att1.token, { kind: "network" });
    expect(mgr.get(scope)?.everUncertain).toBe(true);

    for (const err of [
      mapFeeDbError({}, 401),
      mapFeeDbError({}, 403),
      mapFeeDbError({ code: "40001" }),
      mapFeeDbError({ code: "22023", message: "Invalid amount" }),
      mapFeeDbError({ code: "22023", message: "Idempotency key reused" }),
      mapFeeDbError({ code: "P0002" }),
      mapFeeDbError({ code: "PGRST202" }),
    ]) {
      const retry = await mgr.beginAttempt(scope, payload);
      expect(retry.ok).toBe(true);
      if (!retry.ok) return;
      const res = mgr.markDefinitiveFailure(retry.token, err);
      expect(res).toMatchObject({ ok: false, reason: "uncertain_preserved" });
      expect(mgr.get(scope)?.requestKey).toBe(att1.token.requestKey);
      expect(mgr.get(scope)?.status).toBe("uncertain");
      expect(mgr.get(scope)?.everUncertain).toBe(true);
    }

    // Also verify boolean-only reconcileAndClear does NOT exist on the manager.
    expect("reconcileAndClear" in mgr).toBe(false);

    // Ambiguous 22023 even on attempt #1 fails closed to reconciliation.
    const scopeFresh = makeScope({ intentKey: "pay-slot-fresh" });
    await mgr.acquire(scopeFresh, payload);
    const freshAtt = await mgr.beginAttempt(scopeFresh, payload);
    expect(freshAtt.ok).toBe(true);
    if (!freshAtt.ok) return;
    expect(
      mgr.markDefinitiveFailure(freshAtt.token, {
        kind: "validation",
        code: "22023",
        message: "Stripped",
      }),
    ).toMatchObject({ ok: false, reason: "uncertain_preserved" });

    expect(
      classifyIntentError(mapFeeDbError({}, 401), { everUncertain: true }),
    ).toBe("uncertain");
    expect(
      classifyIntentError(mapFeeDbError({}, 403), { attemptCount: 2 }),
    ).toBe("uncertain");
  });

  it("A2-H04: logout and account switch invalidate delayed callbacks and never resurrect storage", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makePaymentPayload();

    await mgr.acquire(scope, payload);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    // Logout occurs while attempt is in flight.
    invalidateFinancialSession(storage);
    expect(storage.length).toBe(0);

    // Delayed callbacks MUST NOT resurrect cleared storage!
    expect(mgr.markUncertain(att1.token, { kind: "network" })).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
    expect(mgr.markCommitted(att1.token)).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
    expect(storage.length).toBe(0);

    // Account switch during async hashing aborts without writing storage.
    activateFinancialSession(actorA);
    const originalSubtle = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const spy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        activateFinancialSession(actorB);
        return originalSubtle(alg, data);
      });
    const acq = await mgr.acquire(scope, payload);
    spy.mockRestore();
    expect(acq).toMatchObject({ ok: false, reason: "stale_session" });
    expect(storage.length).toBe(0);
    expect(getFinancialSessionState().activeActorId).toBe(actorB);
  });

  it("A2-H05: multiple managers sharing storage stay consistent and cross-tab lock fails closed when unavailable", async () => {
    const storage = createMemoryStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makePaymentPayload();

    // Manager 1 acquires and begins Attempt #1.
    const a1 = await mgr1.acquire(scope, payload);
    expect(a1.ok).toBe(true);
    const att1 = await mgr1.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    // Manager 2 sees the SAME live in-flight record (does NOT overwrite or mint a new key).
    const a2 = await mgr2.acquire(scope, payload);
    expect(a2.ok).toBe(true);
    if (!a2.ok) return;
    expect(a2.reused).toBe(true);
    expect(a2.intent.requestKey).toBe(att1.token.requestKey);
    expect(await mgr2.beginAttempt(scope, payload)).toMatchObject({
      ok: false,
      reason: "already_in_flight",
    });
    expect(mgr1.markCommitted(att1.token).ok).toBe(true);

    // Simulate genuine full tab reload (module memory cleared while sessionStorage remains).
    const attReload = await mgr1.acquire(scope, payload);
    expect(attReload.ok).toBe(true);
    const begun = await mgr1.beginAttempt(scope, payload);
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    __resetLiveAttemptsForReloadTest();

    const mgrAfterReload = new FinancialIntentManager({ storage });
    expect(mgrAfterReload.get(scope)?.status).toBe("uncertain");
    expect(mgrAfterReload.get(scope)?.everUncertain).toBe(true);
    expect(mgrAfterReload.get(scope)?.requestKey).toBe(begun.token.requestKey);

    // Cross-tab lock unavailable -> fails closed when requireCoordination: true.
    vi.stubGlobal("navigator", {});
    expect(getCrossTabCoordinationMode()).toBe("unavailable");
    expect(
      await runWithCrossTabLock(
        actorA,
        instA,
        "collect_payment",
        "pay-slot-1",
        async () => "ok",
        { requireCoordination: true },
      ),
    ).toMatchObject({
      ok: false,
      reason: "cross_tab_coordination_unavailable",
    });

    // Cross-tab lock active in another tab -> blocks concurrent run.
    vi.stubGlobal("navigator", {
      locks: {
        request: async (
          _name: string,
          _opts: unknown,
          cb: (lock: null) => Promise<void>,
        ) => cb(null),
      },
    });
    expect(
      await runWithCrossTabLock(
        actorA,
        instA,
        "collect_payment",
        "pay-slot-1",
        async () => "ok",
      ),
    ).toMatchObject({ ok: false, reason: "concurrent_tab_active" });

    mgr1.dispose();
    mgr2.dispose();
    mgrAfterReload.dispose();
  });

  it("A2-H06 & A2-M03: blocks writes on storage failure/corruption and enforces strict metadata allowlists", async () => {
    // 1. Unavailable storage blocks acquire/writeReady = false (NOT memory_only allowed!)
    const noStore = new FinancialIntentManager({ storage: null });
    expect(noStore.getHealth().writeReady).toBe(false);
    expect(noStore.getHealth().persistenceMode).toBe("blocked");
    expect(
      await noStore.acquire(makeScope(), makePaymentPayload()),
    ).toMatchObject({ ok: false, reason: "storage_unavailable" });

    // 2. QuotaExceededError on setItem blocks submission.
    const quotaStorage: StorageLike = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    const qMgr = new FinancialIntentManager({ storage: quotaStorage });
    expect(await qMgr.acquire(makeScope(), makePaymentPayload())).toMatchObject(
      {
        ok: false,
        reason: "storage_unavailable",
      },
    );
    expect(qMgr.getHealth().writeReady).toBe(false);

    // 3. Corrupted record stays intact and BLOCKS fresh replacement writes.
    const corrupt = createMemoryStorage();
    const bucketKey = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
    corrupt.setItem(bucketKey, "{bad json");
    const cMgr = new FinancialIntentManager({ storage: corrupt });
    expect(await cMgr.acquire(makeScope(), makePaymentPayload())).toMatchObject(
      {
        ok: false,
        reason: "corrupted_pending_state",
      },
    );
    expect(corrupt.getItem(bucketKey)).toBe("{bad json");
    expect(cMgr.getHealth(actorA, instA).corruptedBucketDetected).toBe(true);

    // 4. Extra/injected PII key inside persisted record is rejected as corruption.
    const injected = createMemoryStorage();
    injected.setItem(
      bucketKey,
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [
          {
            schemaVersion: 1,
            actorId: actorA,
            instituteId: instA,
            operation: "collect_payment",
            intentKey: "pay-slot-1",
            intentId: stuA,
            requestKey: createRequestKey(),
            payloadHash: "a".repeat(64),
            status: "pending",
            attemptId: null,
            attemptCount: 0,
            everUncertain: false,
            sessionEpoch: 1,
            createdAt: "2026-12-30T10:00:00Z",
            updatedAt: "2026-12-30T10:00:00Z",
            extra_pii: "9876543210",
          },
        ],
      }),
    );
    const iMgr = new FinancialIntentManager({ storage: injected });
    expect(await iMgr.acquire(makeScope(), makePaymentPayload())).toMatchObject(
      {
        ok: false,
        reason: "corrupted_pending_state",
      },
    );

    // 5. Persisted metadata contains ZERO raw payload values and only allowlisted error codes.
    const cleanStore = createMemoryStorage();
    const cleanMgr = new FinancialIntentManager({ storage: cleanStore });
    const secretPayload = makePaymentPayload({
      p_note: "UTR9988776655 secret student note",
    });
    await cleanMgr.acquire(makeScope(), secretPayload);
    const att = await cleanMgr.beginAttempt(makeScope(), secretPayload);
    expect(att.ok).toBe(true);
    if (!att.ok) return;
    cleanMgr.markUncertain(att.token, {
      kind: "network",
      code: "RAW_SECRET_DB_ERROR_STRING",
    });
    const rawDump = JSON.stringify(cleanStore.dump());
    expect(rawDump).not.toContain("UTR9988776655");
    expect(rawDump).not.toContain("RAW_SECRET_DB_ERROR_STRING");
    expect(cleanMgr.get(makeScope())?.lastErrorCode).toBeUndefined();

    // Unrelated storage key survives clearAllPersistedFinancialIntents.
    cleanStore.setItem("unrelated.key", "keep");
    clearAllPersistedFinancialIntents(cleanStore);
    expect(cleanStore.getItem("unrelated.key")).toBe("keep");
  });
});
