import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  __resetLiveAttemptsForReloadTest,
  activateFinancialSession,
  canonicalizePayload,
  classifyIntentError,
  createOpaqueIntentKey,
  createRequestKey,
  freezeSubmissionPayload,
  getCrossTabCoordinationMode,
  getFinancialSessionState,
  invalidateFinancialSession,
  isValidGeneratedKey,
  isValidOpaqueIntentKey,
  isValidRequestKey,
  runWithCrossTabLock,
  validateGenericRpcBoundary,
  type FinancialIntentRecord,
  type FinancialIntentScope,
  type StorageLike,
} from "./request-keys";
import { mapFeeDbError } from "./fees-api";

const actorA = "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902";
const actorB = "99b8fbf5-d40b-49c1-a8c2-554dd5c4e999";
const instA = "af7c5a3d-3971-4a67-a430-e6315730c085";
const instB = "b99c5a3d-3971-4a67-a430-e6315730c099";
const stuA = "11111111-1111-1111-1111-111111111111";
const slot1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const slot2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function createFaultyStorage(): StorageLike & {
  dump(): Record<string, string>;
  failSetCount: number;
  failGetCount: number;
  alwaysFailSet: boolean;
} {
  const map = new Map<string, string>();
  const store = {
    failSetCount: 0,
    failGetCount: 0,
    alwaysFailSet: false,
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      if (store.failGetCount > 0) {
        store.failGetCount--;
        throw new Error("SecurityError");
      }
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (store.alwaysFailSet) throw new Error("QuotaExceededError");
      if (store.failSetCount > 0) {
        store.failSetCount--;
        throw new Error("QuotaExceededError");
      }
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
  return store;
}

function makeScope(
  overrides: Partial<FinancialIntentScope> = {},
): FinancialIntentScope {
  return {
    actorId: actorA,
    instituteId: instA,
    operation: "collect_payment",
    intentKey: slot1,
    ...overrides,
  };
}

// Matches actual merged 000800 public.collect_payment RPC contract (without p_request_key).
function makeCollectPaymentPayload(overrides: Record<string, unknown> = {}) {
  return {
    p_institute_id: instA,
    p_student_id: stuA,
    p_splits: [{ method: "upi", amount_paise: 150000 }],
    p_allocation_mode: "oldest_first",
    p_manual_allocations: [],
    p_apply_credit: false,
    p_include_future: false,
    p_expected_preview_hash: "preview-hash-001",
    p_confirm: true,
    p_confirm_excess_credit: false,
    p_confirm_duplicate: false,
    p_note: null,
    p_replaces_payment_id: null,
    ...overrides,
  };
}

function validPersistedBase(
  overrides: Partial<FinancialIntentRecord> = {},
): FinancialIntentRecord {
  return {
    schemaVersion: 1,
    actorId: actorA,
    instituteId: instA,
    operation: "collect_payment",
    intentKey: slot1,
    intentId: createRequestKey(),
    requestKey: createRequestKey(),
    payloadHash: "a".repeat(64),
    status: "pending",
    attemptId: null,
    attemptCount: 0,
    stateVersion: 1,
    everUncertain: false,
    sessionEpoch: 1,
    createdAt: "2026-12-30T10:00:00.000Z",
    updatedAt: "2026-12-30T10:00:00.000Z",
    ...overrides,
  };
}

describe("request-keys (Step A2.2 hardened intent lifecycle & adversarial suite)", () => {
  beforeEach(() => {
    invalidateFinancialSession(null);
    activateFinancialSession(actorA);
    vi.unstubAllGlobals();
  });

  it("matches all 16 SQL financial idempotency operations & validates opaque generated keys (A21-M03)", () => {
    expect(FINANCIAL_OPERATIONS).toHaveLength(16);
    const reqKey = createRequestKey();
    const opaqueKey = createOpaqueIntentKey();
    expect(isValidRequestKey(reqKey)).toBe(true);
    expect(isValidGeneratedKey(reqKey)).toBe(true);
    expect(isValidOpaqueIntentKey(opaqueKey)).toBe(true);

    // Names, slugs, emails, phones and non-generated keys are rejected.
    for (const bad of [
      "aarav-singh",
      "pay-slot-1",
      "9876543210",
      "parent@example.com",
      "Aarav Singh",
      "custom-user-key-1234",
      "short",
      "has space inside",
    ]) {
      expect(isValidOpaqueIntentKey(bad)).toBe(false);
    }
    expect(isValidGeneratedKey("arbitrary-non-uuid-key")).toBe(false);
  });

  it("enforces generic RPC contract boundary & rejects caller-supplied request keys (A21-M01)", () => {
    expect(
      validateGenericRpcBoundary(instA, makeCollectPaymentPayload()).ok,
    ).toBe(true);
    expect(
      validateGenericRpcBoundary(
        instA,
        makeCollectPaymentPayload({ p_request_key: "caller-override-1234" }),
      ).ok,
    ).toBe(false);
    expect(
      validateGenericRpcBoundary(
        instA,
        makeCollectPaymentPayload({ request_key: "caller-override-1234" }),
      ).ok,
    ).toBe(false);
    expect(
      validateGenericRpcBoundary(
        instA,
        makeCollectPaymentPayload({ p_institute_id: instB }),
      ).ok,
    ).toBe(false);
    expect(() =>
      canonicalizePayload({ bad: Number.MAX_SAFE_INTEGER + 1 }),
    ).toThrow(/Unsafe integers/);
    const sparse = [1, , 3];
    expect(() => canonicalizePayload(sparse)).toThrow(/Sparse arrays/);
    expect(() => canonicalizePayload({ d: new Date() })).toThrow(
      /plain objects/,
    );
    expect(() => freezeSubmissionPayload({ amount_paise: "150000" })).toThrow(
      /non-negative safe integer/,
    );
  });

  it("A21-H01: rejects delayed acquire/begin when original intent completed, vanished or was replaced; preserves legitimate second payment", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makeCollectPaymentPayload();

    // 1. Delayed beginAttempt when intent commits during async hashing.
    await mgr.acquire(scope, payload);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;
    mgr.markUncertain(att1.token, { kind: "network" });

    const originalSubtle = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const spyBegin = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        // Simulate another concurrent beginAttempt + markCommitted while first begin hashes!
        const concurrent = await mgr.beginAttempt(scope, payload);
        if (concurrent.ok) mgr.markCommitted(concurrent.token);
        return originalSubtle(alg, data);
      });
    const delayedBegin = await mgr.beginAttempt(scope, payload);
    spyBegin.mockRestore();
    expect(delayedBegin).toMatchObject({ ok: false, reason: "intent_changed" });
    expect(mgr.get(scope)).toBeNull();

    // 2. Legitimate subsequent identical payment acquires a BRAND-NEW key cleanly.
    const secondPayment = await mgr.acquire(scope, payload);
    expect(secondPayment.ok).toBe(true);
    if (!secondPayment.ok) return;
    expect(secondPayment.reused).toBe(false);
    expect(secondPayment.intent.requestKey).not.toBe(att1.token.requestKey);
    expect(secondPayment.intent.intentId).not.toBe(att1.token.intentId);

    // 3. Delayed acquire when slot was replaced during async hashing MUST abort.
    const spyAcq = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        const other = await mgr.beginAttempt(scope, payload);
        if (other.ok) mgr.markUncertain(other.token, { kind: "network" });
        return originalSubtle(alg, data);
      });
    const delayedAcq = await mgr.acquire(scope, payload);
    spyAcq.mockRestore();
    expect(delayedAcq).toMatchObject({ ok: false, reason: "intent_changed" });
  });

  it("A21-H02: failed post-submission uncertainty persistence preserves sticky uncertainty even after storage recovers", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makeCollectPaymentPayload();

    await mgr.acquire(scope, payload);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    // Storage write FAILS right when trying to persist uncertainty!
    storage.failSetCount = 1;
    const failedPersist = mgr.markUncertain(att1.token, { kind: "network" });
    expect(failedPersist).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr.getHealth(actorA, instA).pendingStickySync).toBe(true);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    // Still surfaced as uncertain even though storage still holds stale in_flight!
    expect(mgr.get(scope)?.status).toBe("uncertain");
    expect(mgr.get(scope)?.everUncertain).toBe(true);

    // Old token CANNOT clear it as definitive failure after storage recovers!
    const lateFailure = mgr.markDefinitiveFailure(
      att1.token,
      mapFeeDbError({ code: "40001" }),
    );
    expect(lateFailure).toMatchObject({ ok: false, reason: "invalid_state" });

    // Once storage is healthy again, sticky uncertain flushes cleanly to storage!
    const recovered = mgr.get(scope);
    expect(recovered?.status).toBe("uncertain");
    expect(recovered?.everUncertain).toBe(true);
    expect(recovered?.requestKey).toBe(att1.token.requestKey);
    expect(mgr.getHealth(actorA, instA).pendingStickySync).toBe(false);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(true);

    // Retrying with the same key & getting a subsequent error STILL preserves uncertainty!
    const att2 = await mgr.beginAttempt(scope, payload);
    expect(att2.ok).toBe(true);
    if (!att2.ok) return;
    expect(
      mgr.markDefinitiveFailure(att2.token, mapFeeDbError({}, 403)),
    ).toMatchObject({ ok: false, reason: "uncertain_preserved" });
    expect(mgr.get(scope)?.requestKey).toBe(att1.token.requestKey);
  });

  it("A21-H03: fails closed when no authenticated actor is active & prevents cross-account reads", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    await mgr.acquire(scope, makeCollectPaymentPayload());

    // Logged out / no active actor -> EVERY operation fails closed!
    invalidateFinancialSession(null);
    expect(getFinancialSessionState().activeActorId).toBeNull();
    expect(await mgr.acquire(scope, makeCollectPaymentPayload())).toMatchObject(
      {
        ok: false,
        reason: "no_active_session",
      },
    );
    expect(
      await mgr.beginAttempt(scope, makeCollectPaymentPayload()),
    ).toMatchObject({ ok: false, reason: "no_active_session" });
    expect(mgr.get(scope)).toBeNull();
    expect(mgr.listForInstitute(actorA, instA)).toEqual([]);

    // Active actor B cannot read or mutate actor A's metadata.
    activateFinancialSession(actorB);
    expect(mgr.get(scope)).toBeNull();
    expect(mgr.listForInstitute(actorA, instA)).toEqual([]);
    expect(await mgr.acquire(scope, makeCollectPaymentPayload())).toMatchObject(
      {
        ok: false,
        reason: "actor_mismatch",
      },
    );
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["invalid JSON", "{bad"],
    [
      "duplicate slot",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [validPersistedBase(), validPersistedBase()],
      }),
    ],
    [
      "duplicate requestKey across slots",
      (() => {
        const sharedKey = createRequestKey();
        return JSON.stringify({
          schemaVersion: 1,
          actorId: actorA,
          instituteId: instA,
          intents: [
            validPersistedBase({ intentKey: slot1, requestKey: sharedKey }),
            validPersistedBase({ intentKey: slot2, requestKey: sharedKey }),
          ],
        });
      })(),
    ],
    [
      "impossible pending with attemptCount > 0",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [validPersistedBase({ status: "pending", attemptCount: 1 })],
      }),
    ],
    [
      "impossible pending with lastErrorCode",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [
          validPersistedBase({ status: "pending", lastErrorCode: "40001" }),
        ],
      }),
    ],
    [
      "impossible uncertain with everUncertain = false",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [
          validPersistedBase({
            status: "uncertain",
            attemptCount: 1,
            attemptId: createRequestKey(),
            stateVersion: 2,
            everUncertain: false,
          }),
        ],
      }),
    ],
    [
      "impossible in_flight without attemptId",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [
          validPersistedBase({
            status: "in_flight",
            attemptCount: 1,
            attemptId: null,
            stateVersion: 2,
          }),
        ],
      }),
    ],
    [
      "non-generated requestKey",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [validPersistedBase({ requestKey: "manual-bad-key" })],
      }),
    ],
    [
      "extra PII property",
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorA,
        instituteId: instA,
        intents: [{ ...validPersistedBase(), student_name: "Secret" }],
      }),
    ],
  ])(
    "A21-H04: blocks writes without overwriting corrupted storage (%s)",
    async (_label, rawValue) => {
      const storage = createFaultyStorage();
      const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
      storage.setItem(bk, rawValue);
      const mgr = new FinancialIntentManager({ storage });

      expect(
        await mgr.acquire(makeScope(), makeCollectPaymentPayload()),
      ).toMatchObject({
        ok: false,
        reason: "corrupted_pending_state",
      });
      expect(storage.getItem(bk)).toBe(rawValue);
      expect(mgr.getHealth(actorA, instA).corruptedBucketDetected).toBe(true);
      expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    },
  );

  it("A21-M02: treats misleading HTTP 502/500/408/429 & code-only 22023 conservatively", () => {
    // Misleading 502 body claiming "does not exist" or code PGRST202/40001
    expect(
      classifyIntentError(
        mapFeeDbError(
          { code: "PGRST202", message: "Could not find the function" },
          502,
        ),
      ),
    ).toBe("uncertain");
    expect(
      classifyIntentError(
        mapFeeDbError({ code: "40001", message: "Stale preview" }, 502),
      ),
    ).toBe("uncertain");
    expect(
      classifyIntentError(
        mapFeeDbError({ code: "22023", message: "bad" }, 500),
      ),
    ).toBe("uncertain");
    expect(classifyIntentError(mapFeeDbError({}, 408))).toBe("uncertain");
    expect(classifyIntentError(mapFeeDbError({}, 429))).toBe("uncertain");

    // Code-only 22023 MUST fail closed to reconciliation.
    expect(classifyIntentError(mapFeeDbError({ code: "22023" }, 400))).toBe(
      "conflict_needs_reconcile",
    );
    // Explicit non-idempotency 22023 on attempt #1 releases cleanly.
    expect(
      classifyIntentError(
        mapFeeDbError({ code: "22023", message: "Invalid split amount" }, 400),
      ),
    ).toBe("definitive_failure");
    // Proxy 404 without P0002 / missing-function code stays uncertain.
    expect(
      classifyIntentError(mapFeeDbError({ message: "Not Found" }, 404)),
    ).toBe("uncertain");
  });

  it("table-driven adversarial checks: cleanup API removed, concurrent managers, reload & Web Locks", async () => {
    const storage = createFaultyStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });

    // No public cleanup/reconcile bypass methods on manager.
    expect("reconcileAndClear" in mgr1).toBe(false);
    expect("clearScope" in mgr1).toBe(false);
    expect("clearAll" in mgr1).toBe(false);

    const scope = makeScope();
    const payload = makeCollectPaymentPayload();
    const a1 = await mgr1.acquire(scope, payload);
    expect(a1.ok).toBe(true);
    const att1 = await mgr1.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    // Second live manager sees same in_flight record without clobbering.
    expect(await mgr2.beginAttempt(scope, payload)).toMatchObject({
      ok: false,
      reason: "already_in_flight",
    });

    // Reload simulation turns persisted in_flight into uncertain with incremented version.
    __resetLiveAttemptsForReloadTest();
    const reloaded = mgr2.get(scope);
    expect(reloaded?.status).toBe("uncertain");
    expect(reloaded?.everUncertain).toBe(true);
    expect(reloaded?.stateVersion).toBe(3);

    // Web Locks fail-closed option when unavailable.
    vi.stubGlobal("navigator", {});
    expect(getCrossTabCoordinationMode()).toBe("unavailable");
    expect(
      await runWithCrossTabLock(
        actorA,
        instA,
        "collect_payment",
        slot1,
        async () => "ok",
        { requireCoordination: true },
      ),
    ).toMatchObject({
      ok: false,
      reason: "cross_tab_coordination_unavailable",
    });

    // Nested mutation during async hash leaves frozen snapshot intact.
    const mutable = makeCollectPaymentPayload({
      p_splits: [{ method: "cash", amount_paise: 100000 }],
    });
    const originalSubtle = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const spy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        (
          mutable.p_splits as { method: string; amount_paise: number }[]
        )[0].amount_paise = 500000;
        return originalSubtle(alg, data);
      });
    const s2 = makeScope({ intentKey: slot2 });
    const acq2 = await mgr1.acquire(s2, mutable);
    spy.mockRestore();
    expect(acq2.ok).toBe(true);
    if (!acq2.ok) return;
    expect(
      (acq2.snapshot as { p_splits: { amount_paise: number }[] }).p_splits[0]
        .amount_paise,
    ).toBe(100000);
    expect(Object.isFrozen(acq2.snapshot)).toBe(true);
    expect(await mgr1.beginAttempt(s2, mutable)).toMatchObject({
      ok: false,
      reason: "payload_conflict",
    });

    mgr1.dispose();
    mgr2.dispose();
  });
});
