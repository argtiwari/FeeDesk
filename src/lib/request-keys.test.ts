import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  __resetTabCoordinatorForReloadTest,
  activateFinancialSession,
  canonicalizePayload,
  classifyIntentError,
  createOpaqueIntentKey,
  createRequestKey,
  freezeSubmissionPayload,
  getCrossTabCoordinationMode,
  getFinancialSessionState,
  invalidateFinancialSession,
  isValidCanonicalTimestamp,
  isValidGeneratedKey,
  isValidOpaqueIntentKey,
  isValidRequestKey,
  runWithCrossTabLock,
  suspendFinancialSession,
  validateGenericRpcBoundary,
  type AttemptToken,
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
const slot3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function createFaultyStorage(): StorageLike & {
  dump(): Record<string, string>;
  setRaw(k: string, v: string): void;
  failSetCount: number;
  failGetCount: number;
  alwaysFailSet: boolean;
  alwaysFailGet: boolean;
} {
  const map = new Map<string, string>();
  const store = {
    failSetCount: 0,
    failGetCount: 0,
    alwaysFailSet: false,
    alwaysFailGet: false,
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      if (store.alwaysFailGet) throw new Error("SecurityError");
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
      if (store.alwaysFailSet) throw new Error("QuotaExceededError");
      map.delete(key);
    },
    setRaw(k: string, v: string) {
      map.set(k, v);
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

// Uses exact SQL-supported title-case payment methods ('Cash', 'UPI') from 000800.
function makeCollectPaymentPayload(overrides: Record<string, unknown> = {}) {
  return {
    p_institute_id: instA,
    p_student_id: stuA,
    p_splits: [
      { method: "Cash", amount_paise: 50000 },
      { method: "UPI", amount_paise: 100000 },
    ],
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

describe("request-keys (Step A2.3 unified coordinator & adversarial matrix)", () => {
  beforeEach(() => {
    invalidateFinancialSession(null);
    activateFinancialSession(actorA, { workspaceVerified: true });
    vi.unstubAllGlobals();
  });

  it("enforces workspace verification requirement on activation & supports Cash/UPI SQL fixtures", () => {
    expect(() =>
      activateFinancialSession(actorA, {
        workspaceVerified: false as unknown as true,
      }),
    ).toThrow(/Workspace authorization/);

    const payload = makeCollectPaymentPayload();
    expect(validateGenericRpcBoundary(instA, payload).ok).toBe(true);
    expect(payload.p_splits.map((s) => s.method)).toEqual(["Cash", "UPI"]);
    expect(FINANCIAL_OPERATIONS).toHaveLength(16);
    expect(isValidRequestKey(createRequestKey())).toBe(true);
    expect(isValidGeneratedKey(createRequestKey())).toBe(true);
    expect(isValidOpaqueIntentKey(createOpaqueIntentKey())).toBe(true);
    expect(isValidOpaqueIntentKey("aarav-singh")).toBe(false);
    expect(isValidGeneratedKey("manual-bad-key")).toBe(false);
    expect(
      validateGenericRpcBoundary(
        instA,
        makeCollectPaymentPayload({ p_request_key: "hijack-1234" }),
      ).ok,
    ).toBe(false);
    expect(
      validateGenericRpcBoundary(
        instA,
        makeCollectPaymentPayload({ p_institute_id: instB }),
      ).ok,
    ).toBe(false);
  });

  it("isolates buckets across institutes and clears dirty flag cleanly on equal-version matching ack (A22-H02)", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const sA = makeScope({ instituteId: instA, intentKey: slot1 });
    const sB = makeScope({ instituteId: instB, intentKey: slot1 });
    const pA = makeCollectPaymentPayload({ p_institute_id: instA });
    const pB = makeCollectPaymentPayload({ p_institute_id: instB });

    const acqA = await mgr.acquire(sA, pA);
    const acqB = await mgr.acquire(sB, pB);
    expect(acqA.ok && acqB.ok).toBe(true);
    if (!acqA.ok || !acqB.ok) return;
    expect(acqA.intent.requestKey).not.toBe(acqB.intent.requestKey);
    expect(mgr.listForInstitute(actorA, instA)).toHaveLength(1);
    expect(mgr.listForInstitute(actorA, instB)).toHaveLength(1);

    const a1 = await mgr.beginAttempt(sA, pA);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // Equal-version matching uncertain snapshot already present in storage while
    // markUncertain persist fails -> next read acknowledges dirty=false cleanly!
    const bkA = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
    const snap = JSON.parse(storage.dump()[bkA]);
    storage.failSetCount = 1;
    const failed = mgr.markUncertain(a1.token, { kind: "network" });
    expect(failed).toMatchObject({ ok: false, reason: "storage_unavailable" });
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(true);

    // Storage now reflects the exact same equal-version uncertain state.
    snap.intents[0] = {
      ...snap.intents[0],
      status: "uncertain",
      everUncertain: true,
      stateVersion: 3,
      lastErrorKind: "network",
      updatedAt: mgr.get(sA)!.updatedAt,
    };
    storage.setRaw(bkA, JSON.stringify(snap));
    expect(mgr.get(sA)?.status).toBe("uncertain");
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(true);
  });

  it("A22-H01: two simultaneous transactions protect uncertainty across total storage read+write outage", async () => {
    const storage = createFaultyStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const s3 = makeScope({ intentKey: slot3 });
    const payload = makeCollectPaymentPayload();

    // Create three intents (s3 stays pending unrelated record).
    await mgr1.acquire(s1, payload);
    await mgr1.acquire(s2, payload);
    await mgr1.acquire(s3, payload);
    const a1 = await mgr1.beginAttempt(s1, payload);
    const a2 = await mgr2.beginAttempt(s2, payload);
    expect(a1.ok && a2.ok).toBe(true);
    if (!a1.ok || !a2.ok) return;

    // Total storage outage (BOTH getItem AND setItem fail!).
    storage.alwaysFailGet = true;
    storage.alwaysFailSet = true;

    const u1 = mgr1.markUncertain(a1.token, { kind: "network" });
    const u2 = mgr2.markUncertain(a2.token, { kind: "network" });
    expect(u1).toMatchObject({ ok: false, reason: "storage_unavailable" });
    expect(u2).toMatchObject({ ok: false, reason: "storage_unavailable" });
    expect(mgr1.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    expect(mgr2.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    expect(mgr1.getHealth(actorA, instA).writeReady).toBe(false);
    expect(mgr2.getHealth(actorA, instA).writeReady).toBe(false);

    // Even during outage, BOTH live uncertain records stay protected across BOTH managers!
    expect(mgr2.get(s1)?.status).toBe("uncertain");
    expect(mgr1.get(s2)?.status).toBe("uncertain");
    expect(
      mgr2.markDefinitiveFailure(a1.token, mapFeeDbError({ code: "40001" })),
    ).toMatchObject({
      ok: false,
      reason: "invalid_state",
    });

    // Storage recovers -> all three records (two uncertain + unrelated pending s3) survive!
    storage.alwaysFailGet = false;
    storage.alwaysFailSet = false;
    expect(mgr1.get(s1)?.status).toBe("uncertain");
    expect(mgr1.get(s1)?.everUncertain).toBe(true);
    expect(mgr1.get(s2)?.status).toBe("uncertain");
    expect(mgr1.get(s2)?.everUncertain).toBe(true);
    expect(mgr1.get(s3)?.status).toBe("pending");
    expect(mgr1.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
    expect(mgr1.getHealth(actorA, instA).writeReady).toBe(true);
  });

  it("A22-H01: failed markCommitted sync uses tombstone so stale storage never resurrects settled intent", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const payload = makeCollectPaymentPayload();

    await mgr.acquire(s1, payload);
    await mgr.acquire(s2, payload);
    const a1 = await mgr.beginAttempt(s1, payload);
    const a2 = await mgr.beginAttempt(s2, payload);
    expect(a1.ok && a2.ok).toBe(true);
    if (!a1.ok || !a2.ok) return;

    // Commit s1 fails to delete from storage.
    storage.failSetCount = 1;
    expect(mgr.markCommitted(a1.token)).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(true);

    // s2 settles uncertain cleanly right after storage recovers -> s1 stays gone (tombstone flushed), s2 stays uncertain!
    expect(mgr.markUncertain(a2.token, { kind: "network" }).ok).toBe(true);
    expect(mgr.get(s1)).toBeNull();
    expect(mgr.get(s2)?.status).toBe("uncertain");
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
  });

  it("A22-H02: stale stored record never overwrites newer transaction; equal-version recovery ack clears dirty", async () => {
    const storage = createFaultyStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const payload = makeCollectPaymentPayload();

    // Transaction #1 created & committed; keep a snapshot of its stale storage envelope.
    await mgr1.acquire(s1, payload);
    const staleEnvelope =
      storage.dump()[`${INTENT_STORAGE_PREFIX}${actorA}:${instA}`];
    const att1 = await mgr1.beginAttempt(s1, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;
    expect(mgr1.markCommitted(att1.token).ok).toBe(true);

    // Transaction #2 (legitimate subsequent identical payment) created!
    const acq2 = await mgr1.acquire(s1, payload);
    expect(acq2.ok).toBe(true);
    if (!acq2.ok) return;
    const att2 = await mgr1.beginAttempt(s1, payload);
    expect(att2.ok).toBe(true);
    if (!att2.ok) return;
    expect(mgr1.markUncertain(att2.token, { kind: "network" }).ok).toBe(true);

    // Simulate an older manager/storage snapshot suddenly reappearing in storage.
    storage.setRaw(`${INTENT_STORAGE_PREFIX}${actorA}:${instA}`, staleEnvelope);
    // Coordinator MUST keep newer Transaction #2 and rewrite storage!
    expect(mgr2.get(s1)?.intentId).toBe(att2.token.intentId);
    expect(mgr2.get(s1)?.status).toBe("uncertain");
    expect(
      storage.dump()[`${INTENT_STORAGE_PREFIX}${actorA}:${instA}`],
    ).toContain(att2.token.intentId);

    // Equal-version contradictory uncertainty flags trigger corruption block.
    const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
    const currentEnv = JSON.parse(storage.dump()[bk]);
    currentEnv.intents[0].everUncertain = false;
    currentEnv.intents[0].status = "in_flight";
    storage.setRaw(bk, JSON.stringify(currentEnv));
    expect(await mgr2.beginAttempt(s1, payload)).toMatchObject({
      ok: false,
      reason: "corrupted_pending_state",
    });
  });

  it("A22-H03 & A22-M03: Auth 503 suspension pauses new writes while preserving metadata & live settlement", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const payload = makeCollectPaymentPayload();

    await mgr.acquire(s1, payload);
    const a1 = await mgr.beginAttempt(s1, payload);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // Temporary Auth 503 / network outage -> suspend, NOT destructive logout!
    const epochBefore = getFinancialSessionState().sessionEpoch;
    suspendFinancialSession();
    expect(getFinancialSessionState().authState).toBe("suspended");
    expect(getFinancialSessionState().sessionEpoch).toBe(epochBefore);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);

    // New submissions are paused.
    expect(await mgr.acquire(s2, payload)).toMatchObject({
      ok: false,
      reason: "session_suspended",
    });
    // Live in-flight attempt from same actor/epoch CAN still record uncertainty!
    expect(mgr.markUncertain(a1.token, { kind: "network" }).ok).toBe(true);

    // Same account recovers after Auth + workspace verification succeeds.
    activateFinancialSession(actorA, { workspaceVerified: true });
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(true);
    // Unresolved requestKey is preserved (never silently replaced!).
    expect(mgr.get(s1)?.requestKey).toBe(a1.token.requestKey);
    expect(mgr.get(s1)?.status).toBe("uncertain");

    // Confirmed logout invalidates epoch, blocks reads/writes and purges storage.
    invalidateFinancialSession(storage);
    expect(getFinancialSessionState().authState).toBe("inactive");
    expect(storage.length).toBe(0);
    expect(mgr.markCommitted(a1.token)).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
    expect(await mgr.acquire(s1, payload)).toMatchObject({
      ok: false,
      reason: "no_active_session",
    });
  });

  it("A22-M01: separates read authorization from conservative write classification on contradictory errors", () => {
    // Contradictory HTTP 401 + SQLSTATE 23514:
    const err401_23514 = mapFeeDbError(
      { code: "23514", message: "Check" },
      401,
    );
    expect(err401_23514.kind).toBe("auth_invalid"); // Read fails closed!
    expect(classifyIntentError(err401_23514)).toBe("uncertain"); // Write stays conservative!

    // Contradictory HTTP 403 + SQLSTATE 40001:
    const err403_40001 = mapFeeDbError({ code: "40001" }, 403);
    expect(err403_40001.kind).toBe("permission_denied"); // Read fails closed!
    expect(classifyIntentError(err403_40001)).toBe("uncertain"); // Write stays conservative!

    // Contradictory HTTP 502 + SQLSTATE 42501:
    const err502_42501 = mapFeeDbError({ code: "42501" }, 502);
    expect(err502_42501.kind).toBe("network"); // Read doesn't false-logout!
    expect(classifyIntentError(err502_42501)).toBe("uncertain"); // Write stays conservative!

    // Code-only 22023 and proxy 404 stay conservative:
    expect(classifyIntentError(mapFeeDbError({ code: "22023" }, 400))).toBe(
      "conflict_needs_reconcile",
    );
    expect(
      classifyIntentError(mapFeeDbError({ message: "Not Found" }, 404)),
    ).toBe("uncertain");
  });

  it("A22-M02: enforces exact reachable persisted states, canonical timestamps, counter overflow & runtime token epoch", async () => {
    expect(isValidCanonicalTimestamp("2026-12-30T10:00:00.000Z")).toBe(true);
    expect(isValidCanonicalTimestamp("2026-02-30T00:00:00.000Z")).toBe(false);
    expect(isValidCanonicalTimestamp("2026-12-30T10:00:00Z")).toBe(false);
    expect(isValidCanonicalTimestamp("not-a-date")).toBe(false);

    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;

    // Impossible reachable-state cases rejected without overwriting storage.
    const impossible: FinancialIntentRecord[] = [
      validPersistedBase({ status: "pending", stateVersion: 2 }),
      validPersistedBase({
        status: "in_flight",
        attemptCount: 1,
        attemptId: createRequestKey(),
        stateVersion: 2,
        everUncertain: true,
      }),
      validPersistedBase({
        status: "in_flight",
        attemptCount: 1,
        attemptId: createRequestKey(),
        stateVersion: 3, // should be 2!
      }),
      validPersistedBase({
        status: "uncertain",
        attemptCount: 1,
        attemptId: createRequestKey(),
        stateVersion: 2, // should be 3!
        everUncertain: true,
      }),
      validPersistedBase({
        attemptCount: Number.MAX_SAFE_INTEGER,
        stateVersion: Number.MAX_SAFE_INTEGER,
        status: "uncertain",
        attemptId: createRequestKey(),
        everUncertain: true,
      }),
      validPersistedBase({ createdAt: "2026-12-30T10:00:00Z" }),
    ];

    for (const rec of impossible) {
      const m = new FinancialIntentManager({ storage: createFaultyStorage() });
      const st = createFaultyStorage();
      const mm = new FinancialIntentManager({ storage: st });
      st.setRaw(
        bk,
        JSON.stringify({
          schemaVersion: 1,
          actorId: actorA,
          instituteId: instA,
          intents: [rec],
        }),
      );
      expect(await mm.acquire(s1, makeCollectPaymentPayload())).toMatchObject({
        ok: false,
        reason: "corrupted_pending_state",
      });
      void m;
    }

    // Missing/malformed runtime attempt-token epoch rejected.
    await mgr.acquire(s1, makeCollectPaymentPayload());
    const a1 = await mgr.beginAttempt(s1, makeCollectPaymentPayload());
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;
    const badToken = {
      ...a1.token,
      sessionEpoch: undefined,
    } as unknown as AttemptToken;
    expect(mgr.markCommitted(badToken)).toMatchObject({
      ok: false,
      reason: "stale_token",
    });

    // Simulate reload -> in_flight (ver 2) upgrades to uncertain (ver 3).
    __resetTabCoordinatorForReloadTest(storage);
    const recovered = mgr.get(s1);
    expect(recovered?.status).toBe("uncertain");
    expect(recovered?.stateVersion).toBe(3);
    expect(recovered?.everUncertain).toBe(true);

    // Unsafe integer payload rejected.
    expect(() =>
      canonicalizePayload({ bad: Number.MAX_SAFE_INTEGER + 1 }),
    ).toThrow(/Unsafe integers/);
    expect(() => freezeSubmissionPayload({ amount_paise: "150000" })).toThrow(
      /non-negative safe integer/,
    );

    // Web Locks unavailable fail-closed.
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
  });

  it("preserves A2/A2.1/A2.2 safeguards: async intent change, nested freeze, account switch & no cleanup bypass", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    expect("reconcileAndClear" in mgr).toBe(false);
    expect("clearScope" in mgr).toBe(false);
    expect("clearAll" in mgr).toBe(false);

    const s1 = makeScope({ intentKey: slot1 });
    const mutable = makeCollectPaymentPayload();
    const origDigest = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const spyFreeze = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        (
          mutable.p_splits as { method: string; amount_paise: number }[]
        )[0].amount_paise = 99999;
        return origDigest(alg, data);
      });
    const acq = await mgr.acquire(s1, mutable);
    spyFreeze.mockRestore();
    expect(acq.ok).toBe(true);
    if (!acq.ok) return;
    expect(
      (acq.snapshot as { p_splits: { amount_paise: number }[] }).p_splits[0]
        .amount_paise,
    ).toBe(50000);
    expect(Object.isFrozen(acq.snapshot)).toBe(true);

    // Delayed beginAttempt aborted when actor switches during async hash.
    const goodPayload = makeCollectPaymentPayload();
    const spySwitch = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        activateFinancialSession(actorB, { workspaceVerified: true });
        return origDigest(alg, data);
      });
    expect(await mgr.beginAttempt(s1, goodPayload)).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
    spySwitch.mockRestore();
    expect(mgr.get(s1)).toBeNull();
  });
});
