import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  __getActiveCoordinatorCountForTest,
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
const slot4 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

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
      if (store.failSetCount > 0) {
        store.failSetCount--;
        throw new Error("QuotaExceededError");
      }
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

function makeEnvelope(
  intents: unknown[],
  actorId = actorA,
  instituteId = instA,
): string {
  return JSON.stringify({
    schemaVersion: 1,
    actorId,
    instituteId,
    intents,
  });
}

describe("request-keys (Step A2.4 hardened coordinator & adversarial suite)", () => {
  beforeEach(() => {
    invalidateFinancialSession(null);
    activateFinancialSession(actorA, { workspaceVerified: true });
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // Restored A2.2 / A2.1 contract & identifier validation (A23-M04)
  // -------------------------------------------------------------------------

  it("matches all 16 SQL financial idempotency operations & validates opaque generated keys (A21-M03, A23-M04)", () => {
    expect(() =>
      activateFinancialSession(actorA, {
        workspaceVerified: false as unknown as true,
      }),
    ).toThrow(/Workspace authorization/);

    expect(FINANCIAL_OPERATIONS).toHaveLength(16);
    const reqKey = createRequestKey();
    const opaqueKey = createOpaqueIntentKey();
    expect(isValidRequestKey(reqKey)).toBe(true);
    expect(isValidGeneratedKey(reqKey)).toBe(true);
    expect(isValidOpaqueIntentKey(opaqueKey)).toBe(true);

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
    expect(isValidGeneratedKey("manual-bad-key")).toBe(false);
    expect(isValidGeneratedKey("arbitrary-non-uuid-key")).toBe(false);
  });

  it("enforces generic RPC boundary, rejects caller request keys, sparse arrays & non-plain objects (A21-M01, A23-M04)", () => {
    const payload = makeCollectPaymentPayload();
    expect(validateGenericRpcBoundary(instA, payload).ok).toBe(true);
    expect(payload.p_splits.map((s) => s.method)).toEqual(["Cash", "UPI"]);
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

  // -------------------------------------------------------------------------
  // Restored A2.2 async lifecycle & auth isolation coverage (A23-M04)
  // -------------------------------------------------------------------------

  it("A21-H01: rejects delayed acquire/begin when original intent completed or was replaced; preserves legitimate second payment", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makeCollectPaymentPayload();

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
        const concurrent = await mgr.beginAttempt(scope, payload);
        if (concurrent.ok) mgr.markCommitted(concurrent.token);
        return originalSubtle(alg, data);
      });
    const delayedBegin = await mgr.beginAttempt(scope, payload);
    spyBegin.mockRestore();
    expect(delayedBegin).toMatchObject({ ok: false, reason: "intent_changed" });
    expect(mgr.get(scope)).toBeNull();

    // Legitimate subsequent identical payment acquires a BRAND-NEW key cleanly.
    const secondPayment = await mgr.acquire(scope, payload);
    expect(secondPayment.ok).toBe(true);
    if (!secondPayment.ok) return;
    expect(secondPayment.reused).toBe(false);
    expect(secondPayment.intent.requestKey).not.toBe(att1.token.requestKey);
    expect(secondPayment.intent.intentId).not.toBe(att1.token.intentId);

    // Delayed acquire when slot was replaced during async hashing MUST abort.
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

  it("A21-H02 & A23-M04: prior uncertainty followed by auth rejection (403) preserves original requestKey", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    const payload = makeCollectPaymentPayload();

    await mgr.acquire(scope, payload);
    const att1 = await mgr.beginAttempt(scope, payload);
    expect(att1.ok).toBe(true);
    if (!att1.ok) return;

    storage.failSetCount = 1;
    expect(mgr.markUncertain(att1.token, { kind: "network" })).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);

    // Old token cannot clear it as definitive failure.
    expect(
      mgr.markDefinitiveFailure(att1.token, mapFeeDbError({ code: "40001" })),
    ).toMatchObject({ ok: false, reason: "invalid_state" });

    // Recovery flushes cleanly.
    expect(mgr.get(scope)?.status).toBe("uncertain");
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(false);

    // Retry receiving HTTP 403 STILL preserves original requestKey!
    const att2 = await mgr.beginAttempt(scope, payload);
    expect(att2.ok).toBe(true);
    if (!att2.ok) return;
    expect(
      mgr.markDefinitiveFailure(att2.token, mapFeeDbError({}, 403)),
    ).toMatchObject({ ok: false, reason: "uncertain_preserved" });
    expect(mgr.get(scope)?.requestKey).toBe(att1.token.requestKey);
  });

  it("A21-H03 & A23-L01: inactive/cross-account sessions fail closed & align scoped health with actor eligibility", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();
    await mgr.acquire(scope, makeCollectPaymentPayload());

    invalidateFinancialSession(null);
    expect(getFinancialSessionState().activeActorId).toBeNull();
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    expect(await mgr.acquire(scope, makeCollectPaymentPayload())).toMatchObject(
      { ok: false, reason: "no_active_session" },
    );
    expect(
      await mgr.beginAttempt(scope, makeCollectPaymentPayload()),
    ).toMatchObject({ ok: false, reason: "no_active_session" });
    expect(mgr.get(scope)).toBeNull();
    expect(mgr.listForInstitute(actorA, instA)).toEqual([]);

    // Active actor B cannot read actor A's metadata, and scoped health for A reports writeReady=false!
    activateFinancialSession(actorB, { workspaceVerified: true });
    expect(mgr.getHealth(actorB, instA).writeReady).toBe(true);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    expect(mgr.getHealth("not-a-uuid", instA).writeReady).toBe(false);
    expect(mgr.get(scope)).toBeNull();
    expect(mgr.listForInstitute(actorA, instA)).toEqual([]);
    expect(await mgr.acquire(scope, makeCollectPaymentPayload())).toMatchObject(
      { ok: false, reason: "actor_mismatch" },
    );
  });

  // -------------------------------------------------------------------------
  // A23-H01 — Immutable recovery identity & fixed equal-version ack fixture
  // -------------------------------------------------------------------------

  it("A23-H01: rejects contradictory equal- and newer-version records while accepting exact matching ack", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const sA = makeScope({ instituteId: instA, intentKey: slot1 });
    const pA = makeCollectPaymentPayload({ p_institute_id: instA });
    const bkA = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;

    await mgr.acquire(sA, pA);
    const a1 = await mgr.beginAttempt(sA, pA);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // 1. Fixed equal-version ack fixture: snapshot BEFORE fail, verify dirty=true,
    //    then write exact matching record directly via setRaw without premature sync!
    const preFailEnv = JSON.parse(storage.dump()[bkA]);
    storage.failSetCount = 1;
    const failedUnc = mgr.markUncertain(a1.token, { kind: "network" });
    expect(failedUnc).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    const exactMatch = !failedUnc.ok ? failedUnc.existing! : undefined!;
    preFailEnv.intents[0] = { ...exactMatch };
    storage.setRaw(bkA, JSON.stringify(preFailEnv));
    // Verify pendingRecoverySync is STILL true before triggering sync!
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    expect(mgr.get(sA)?.requestKey).toBe(a1.token.requestKey);
    expect(mgr.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(true);

    // 2. Equal-version contradictory records (ALL structurally valid at exact
    //    same stateVersion=3!) MUST trigger corruption (never ack!).
    const equalMutations: Array<[string, Partial<FinancialIntentRecord>]> = [
      ["requestKey changed", { requestKey: createRequestKey() }],
      ["payloadHash changed", { payloadHash: "f".repeat(64) }],
      ["attemptId changed", { attemptId: createRequestKey() }],
      ["updatedAt changed", { updatedAt: "2026-12-30T11:11:11.000Z" }],
      ["createdAt changed", { createdAt: "2026-12-30T09:00:00.000Z" }],
      ["sessionEpoch changed", { sessionEpoch: exactMatch.sessionEpoch + 1 }],
      ["lastErrorKind changed", { lastErrorKind: "unknown" }],
      ["lastErrorCode changed", { lastErrorCode: "40001" }],
    ];
    for (const [label, patch] of equalMutations) {
      const st = createFaultyStorage();
      const mm = new FinancialIntentManager({ storage: st });
      await mm.acquire(sA, pA);
      const att = await mm.beginAttempt(sA, pA);
      expect(att.ok, label).toBe(true);
      if (!att.ok) return;
      st.failSetCount = 1;
      mm.markUncertain(att.token, { kind: "network" });
      const live = mm.get(sA)!;
      const badRec = { ...live, ...patch };
      const raw = makeEnvelope([badRec]);
      st.setRaw(bkA, raw);
      expect(await mm.beginAttempt(sA, pA), label).toMatchObject({
        ok: false,
        reason: "corrupted_pending_state",
      });
      // Original contradictory storage must NOT be overwritten/deleted!
      expect(st.dump()[bkA], label).toBe(raw);
      expect(mm.get(sA)?.requestKey, label).toBe(att.token.requestKey);
    }

    // 3. Newer-version contradictory records (changed requestKey, payloadHash,
    //    createdAt, or same attemptCount invalid jump) MUST block recovery!
    const newerMutations: Array<[string, Partial<FinancialIntentRecord>]> = [
      [
        "newer version changed requestKey",
        {
          requestKey: createRequestKey(),
          status: "in_flight",
          attemptCount: 2,
          stateVersion: 4,
          attemptId: createRequestKey(),
          everUncertain: true,
        },
      ],
      [
        "newer version changed payloadHash",
        {
          payloadHash: "e".repeat(64),
          status: "in_flight",
          attemptCount: 2,
          stateVersion: 4,
          attemptId: createRequestKey(),
          everUncertain: true,
        },
      ],
      [
        "newer version changed createdAt",
        {
          createdAt: "2026-12-30T08:00:00.000Z",
          status: "in_flight",
          attemptCount: 2,
          stateVersion: 4,
          attemptId: createRequestKey(),
          everUncertain: true,
        },
      ],
      [
        "newer version reused attemptId on retry",
        {
          status: "in_flight",
          attemptCount: 2,
          stateVersion: 4,
          everUncertain: true,
          // attemptId deliberately unchanged from attempt #1!
        },
      ],
      [
        "newer version regressed everUncertain",
        {
          status: "in_flight",
          attemptCount: 2,
          stateVersion: 4,
          attemptId: createRequestKey(),
          everUncertain: false,
        },
      ],
    ];
    for (const [label, patch] of newerMutations) {
      const st = createFaultyStorage();
      const mm = new FinancialIntentManager({ storage: st });
      await mm.acquire(sA, pA);
      const att = await mm.beginAttempt(sA, pA);
      expect(att.ok, label).toBe(true);
      if (!att.ok) return;
      mm.markUncertain(att.token, { kind: "network" });
      const live = mm.get(sA)!;
      const raw = makeEnvelope([{ ...live, ...patch }]);
      st.setRaw(bkA, raw);
      expect(await mm.beginAttempt(sA, pA), label).toMatchObject({
        ok: false,
        reason: "corrupted_pending_state",
      });
      expect(st.dump()[bkA], label).toBe(raw);
      // Reload/retry must NOT silently adopt a contradictory requestKey.
      expect(mm.get(sA)?.requestKey, label).toBe(att.token.requestKey);
    }
  });

  // -------------------------------------------------------------------------
  // A23-H02 — Non-destructive settlement synchronization & outage matrix
  // -------------------------------------------------------------------------

  it("A23-H02: preserves unknown unrelated records & corrupted storage during settlement outages", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const s3 = makeScope({ intentKey: slot3 });
    const payload = makeCollectPaymentPayload();
    const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;

    await mgr.acquire(s1, payload);
    const a1 = await mgr.beginAttempt(s1, payload);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // External/unrelated valid record (s3) appears in storage right before commit flush!
    const unknownRec = validPersistedBase({
      intentKey: slot3,
      intentId: createRequestKey(),
      requestKey: createRequestKey(),
      status: "uncertain",
      attemptId: createRequestKey(),
      attemptCount: 1,
      stateVersion: 3,
      everUncertain: true,
    });
    const envWithUnknown = JSON.parse(storage.dump()[bk]);
    envWithUnknown.intents.push(unknownRec);
    storage.setRaw(bk, JSON.stringify(envWithUnknown));

    // Committing s1 must NOT erase unknown record s3 or call removeItem!
    expect(mgr.markCommitted(a1.token).ok).toBe(true);
    expect(mgr.get(s1)).toBeNull();
    expect(mgr.get(s3)?.intentId).toBe(unknownRec.intentId);
    expect(storage.dump()[bk]).toContain(unknownRec.intentId);

    // Corrupted storage appearing while s2 is in_flight must NOT be overwritten or deleted on commit!
    await mgr.acquire(s2, payload);
    const a2 = await mgr.beginAttempt(s2, payload);
    expect(a2.ok).toBe(true);
    if (!a2.ok) return;
    const corruptRaw = "{corrupted-external-write";
    storage.setRaw(bk, corruptRaw);
    expect(mgr.markCommitted(a2.token)).toMatchObject({
      ok: false,
      reason: "corrupted_pending_state",
    });
    expect(storage.dump()[bk]).toBe(corruptRaw);
    expect(mgr.getHealth(actorA, instA).corruptedBucketDetected).toBe(true);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    // Live outcome was still recorded in memory (s2 gone, s3 still intact).
    expect(mgr.get(s2)).toBeNull();
    expect(mgr.get(s3)?.intentId).toBe(unknownRec.intentId);

    // Tombstone for s2 on slot2 must NOT destroy unrelated record s4 if created on slot4.
    const st2 = createFaultyStorage();
    const m2 = new FinancialIntentManager({ storage: st2 });
    await m2.acquire(s1, payload);
    const b1 = await m2.beginAttempt(s1, payload);
    expect(b1.ok).toBe(true);
    if (!b1.ok) return;
    st2.failSetCount = 1;
    expect(m2.markCommitted(b1.token)).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(m2.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    // Insert unrelated s4 directly into storage before recovery flush.
    const unrelatedS4 = validPersistedBase({ intentKey: slot4 });
    const st2Env = JSON.parse(st2.dump()[bk]);
    st2Env.intents.push(unrelatedS4);
    st2.setRaw(bk, JSON.stringify(st2Env));
    // Recovery sync removes settled s1 (tombstone) AND preserves unrelated s4!
    expect(m2.get(s1)).toBeNull();
    expect(m2.get(slotScope(slot4))?.intentId).toBe(unrelatedS4.intentId);
    expect(m2.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
  });

  // -------------------------------------------------------------------------
  // A23-M03 — Recovered newer persisted in_flight without matching live owner
  // -------------------------------------------------------------------------

  it("A23-M03: recovers newer persisted in_flight record without live owner conservatively as uncertain", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const payload = makeCollectPaymentPayload();
    const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;

    await mgr.acquire(s1, payload);
    const a1 = await mgr.beginAttempt(s1, payload);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // External/newer in_flight attempt #2 (different attemptId, no live owner in this tab!)
    const foreignAttemptId = createRequestKey();
    const live = mgr.get(s1)!;
    const newerForeignInFlight: FinancialIntentRecord = {
      ...live,
      status: "in_flight",
      attemptId: foreignAttemptId,
      attemptCount: 2,
      stateVersion: 4,
      everUncertain: true,
      updatedAt: new Date(Date.parse(live.updatedAt) + 60_000).toISOString(),
    };
    storage.setRaw(bk, makeEnvelope([newerForeignInFlight]));

    // Without needing a full browser reload, mgr.get recovers it conservatively as uncertain (ver 5)!
    const recovered = mgr.get(s1);
    expect(mgr.getHealth(actorA, instA).corruptedBucketDetected).toBe(false);
    expect(recovered?.status).toBe("uncertain");
    expect(recovered?.everUncertain).toBe(true);
    expect(recovered?.attemptCount).toBe(2);
    expect(recovered?.stateVersion).toBe(5);
    expect(recovered?.attemptId).toBe(foreignAttemptId);
    expect(recovered?.requestKey).toBe(a1.token.requestKey);
    // Original stale token CANNOT settle it!
    expect(mgr.markCommitted(a1.token)).toMatchObject({
      ok: false,
      reason: "stale_token",
    });

    // Pending (attemptCount=0) progressing externally to first in_flight (attemptCount=1, everUncertain=false)
    // without live owner also recovers cleanly as uncertain (ver 3) instead of false corruption!
    const stPending = createFaultyStorage();
    const mgrPending = new FinancialIntentManager({ storage: stPending });
    const sP = makeScope({ intentKey: slot2 });
    await mgrPending.acquire(sP, payload);
    const liveP = mgrPending.get(sP)!;
    const extAttemptId = createRequestKey();
    stPending.setRaw(
      bk,
      makeEnvelope([
        {
          ...liveP,
          status: "in_flight",
          attemptId: extAttemptId,
          attemptCount: 1,
          stateVersion: 2,
          everUncertain: false,
          updatedAt: new Date(Date.parse(liveP.updatedAt) + 1000).toISOString(),
        },
      ]),
    );
    const recP = mgrPending.get(sP);
    expect(mgrPending.getHealth(actorA, instA).corruptedBucketDetected).toBe(
      false,
    );
    expect(recP?.status).toBe("uncertain");
    expect(recP?.stateVersion).toBe(3);
    expect(recP?.attemptId).toBe(extAttemptId);
    expect(recP?.requestKey).toBe(liveP.requestKey);

    // Cross-intent requestKey collision with an existing in-memory intent blocks as corrupted!
    const stCol = createFaultyStorage();
    const mgrCol = new FinancialIntentManager({ storage: stCol });
    await mgrCol.acquire(s1, payload);
    const liveCol = mgrCol.get(s1)!;
    stCol.setRaw(
      bk,
      makeEnvelope([
        validPersistedBase({
          intentKey: slot3,
          intentId: createRequestKey(),
          requestKey: liveCol.requestKey,
        }),
      ]),
    );
    expect(await mgrCol.beginAttempt(s1, payload)).toMatchObject({
      ok: false,
      reason: "corrupted_pending_state",
    });
  });

  // -------------------------------------------------------------------------
  // Simultaneous outage + tombstone + stale envelope (preserved A2.3 tests)
  // -------------------------------------------------------------------------

  it("A22-H01 & institute isolation: simultaneous transactions survive total storage read+write outage", async () => {
    const storage = createFaultyStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });
    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const s3 = makeScope({ intentKey: slot3 });
    const sB = makeScope({ instituteId: instB, intentKey: slot1 });
    const payload = makeCollectPaymentPayload();

    const acqA = await mgr1.acquire(s1, payload);
    const acqB = await mgr1.acquire(
      sB,
      makeCollectPaymentPayload({ p_institute_id: instB }),
    );
    expect(acqA.ok && acqB.ok).toBe(true);
    if (!acqA.ok || !acqB.ok) return;
    expect(acqA.intent.requestKey).not.toBe(acqB.intent.requestKey);

    await mgr1.acquire(s2, payload);
    await mgr1.acquire(s3, payload);
    const a1 = await mgr1.beginAttempt(s1, payload);
    const a2 = await mgr2.beginAttempt(s2, payload);
    expect(a1.ok && a2.ok).toBe(true);
    if (!a1.ok || !a2.ok) return;

    // Repeated total storage outage (BOTH getItem AND setItem fail!)
    storage.alwaysFailGet = true;
    storage.alwaysFailSet = true;
    expect(mgr1.markUncertain(a1.token, { kind: "network" })).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr2.markUncertain(a2.token, { kind: "network" })).toMatchObject({
      ok: false,
      reason: "storage_unavailable",
    });
    expect(mgr2.get(s1)?.status).toBe("uncertain");
    expect(mgr1.get(s2)?.status).toBe("uncertain");
    expect(
      mgr2.markDefinitiveFailure(a1.token, mapFeeDbError({ code: "40001" })),
    ).toMatchObject({ ok: false, reason: "invalid_state" });
    expect(mgr1.getHealth(actorA, instA).pendingRecoverySync).toBe(true);
    expect(mgr1.getHealth(actorA, instA).writeReady).toBe(false);

    // Storage recovers -> all records survive intact!
    storage.alwaysFailGet = false;
    storage.alwaysFailSet = false;
    expect(mgr1.get(s1)?.status).toBe("uncertain");
    expect(mgr1.get(s2)?.status).toBe("uncertain");
    expect(mgr1.get(s3)?.status).toBe("pending");
    expect(mgr1.getHealth(actorA, instA).pendingRecoverySync).toBe(false);
    expect(mgr1.getHealth(actorA, instA).writeReady).toBe(true);
  });

  // -------------------------------------------------------------------------
  // A23-M04 — Restored corrupted-storage table preserving original raw value
  // -------------------------------------------------------------------------

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["invalid JSON", "{bad"],
    [
      "duplicate slot",
      makeEnvelope([validPersistedBase(), validPersistedBase()]),
    ],
    [
      "duplicate intentId across slots",
      (() => {
        const sharedIntentId = createRequestKey();
        return makeEnvelope([
          validPersistedBase({ intentKey: slot1, intentId: sharedIntentId }),
          validPersistedBase({ intentKey: slot2, intentId: sharedIntentId }),
        ]);
      })(),
    ],
    [
      "duplicate requestKey across slots",
      (() => {
        const sharedKey = createRequestKey();
        return makeEnvelope([
          validPersistedBase({ intentKey: slot1, requestKey: sharedKey }),
          validPersistedBase({ intentKey: slot2, requestKey: sharedKey }),
        ]);
      })(),
    ],
    [
      "impossible pending with attemptCount > 0",
      makeEnvelope([
        validPersistedBase({ status: "pending", attemptCount: 1 }),
      ]),
    ],
    [
      "impossible pending with stateVersion 2",
      makeEnvelope([
        validPersistedBase({ status: "pending", stateVersion: 2 }),
      ]),
    ],
    [
      "impossible pending with lastErrorCode",
      makeEnvelope([
        validPersistedBase({ status: "pending", lastErrorCode: "40001" }),
      ]),
    ],
    [
      "impossible in_flight attemptCount=1 with everUncertain=true",
      makeEnvelope([
        validPersistedBase({
          status: "in_flight",
          attemptCount: 1,
          attemptId: createRequestKey(),
          stateVersion: 2,
          everUncertain: true,
        }),
      ]),
    ],
    [
      "A23-L01 impossible in_flight attemptCount=2 with everUncertain=false",
      makeEnvelope([
        validPersistedBase({
          status: "in_flight",
          attemptCount: 2,
          attemptId: createRequestKey(),
          stateVersion: 4,
          everUncertain: false,
        }),
      ]),
    ],
    [
      "impossible in_flight without attemptId",
      makeEnvelope([
        validPersistedBase({
          status: "in_flight",
          attemptCount: 1,
          attemptId: null,
          stateVersion: 2,
        }),
      ]),
    ],
    [
      "impossible in_flight stateVersion=3",
      makeEnvelope([
        validPersistedBase({
          status: "in_flight",
          attemptCount: 1,
          attemptId: createRequestKey(),
          stateVersion: 3,
        }),
      ]),
    ],
    [
      "impossible uncertain with everUncertain=false",
      makeEnvelope([
        validPersistedBase({
          status: "uncertain",
          attemptCount: 1,
          attemptId: createRequestKey(),
          stateVersion: 3,
          everUncertain: false,
        }),
      ]),
    ],
    [
      "impossible uncertain stateVersion=2",
      makeEnvelope([
        validPersistedBase({
          status: "uncertain",
          attemptCount: 1,
          attemptId: createRequestKey(),
          stateVersion: 2,
          everUncertain: true,
        }),
      ]),
    ],
    [
      "counter overflow record",
      makeEnvelope([
        validPersistedBase({
          attemptCount: Number.MAX_SAFE_INTEGER,
          stateVersion: Number.MAX_SAFE_INTEGER,
          status: "uncertain",
          attemptId: createRequestKey(),
          everUncertain: true,
        }),
      ]),
    ],
    [
      "non-canonical timestamp",
      makeEnvelope([validPersistedBase({ createdAt: "2026-12-30T10:00:00Z" })]),
    ],
    [
      "non-generated requestKey",
      makeEnvelope([validPersistedBase({ requestKey: "manual-bad-key" })]),
    ],
    [
      "extra PII property",
      makeEnvelope([{ ...validPersistedBase(), student_name: "Secret" }]),
    ],
  ])(
    "A21-H04 / A23-M04 / A23-L01: blocks writes without overwriting corrupted storage (%s)",
    async (_label, rawValue) => {
      const storage = createFaultyStorage();
      const bk = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
      storage.setItem(bk, rawValue);
      const mgr = new FinancialIntentManager({ storage });

      expect(
        await mgr.acquire(makeScope(), makeCollectPaymentPayload()),
      ).toMatchObject({ ok: false, reason: "corrupted_pending_state" });
      expect(storage.getItem(bk)).toBe(rawValue);
      expect(mgr.getHealth(actorA, instA).corruptedBucketDetected).toBe(true);
      expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    },
  );

  // -------------------------------------------------------------------------
  // A23-M02 — Contradictory HTTP 404 write errors & actual manager settlement
  // -------------------------------------------------------------------------

  it("A23-M02: contradictory HTTP 404 responses preserve unresolved request keys in actual settlement", async () => {
    // Contradictory 401/403/502/22023 protections preserved.
    expect(classifyIntentError(mapFeeDbError({ code: "23514" }, 401))).toBe(
      "uncertain",
    );
    expect(classifyIntentError(mapFeeDbError({ code: "40001" }, 403))).toBe(
      "uncertain",
    );
    expect(classifyIntentError(mapFeeDbError({ code: "42501" }, 502))).toBe(
      "uncertain",
    );
    expect(classifyIntentError(mapFeeDbError({}, 408))).toBe("uncertain");
    expect(classifyIntentError(mapFeeDbError({}, 429))).toBe("uncertain");
    expect(classifyIntentError(mapFeeDbError({ code: "22023" }, 400))).toBe(
      "conflict_needs_reconcile",
    );

    // Every contradictory / ambiguous HTTP 404 must NOT release the request key!
    const ambiguous404s = [
      mapFeeDbError({ code: "40001" }, 404),
      mapFeeDbError({ code: "23514" }, 404),
      mapFeeDbError({ code: "PGRST301" }, 404),
      mapFeeDbError({ code: "42501" }, 404),
      mapFeeDbError({ message: "Not Found" }, 404),
    ];
    for (const err of ambiguous404s) {
      expect(classifyIntentError(err)).toBe("uncertain");
      const storage = createFaultyStorage();
      const mgr = new FinancialIntentManager({ storage });
      const s1 = makeScope({ intentKey: slot1 });
      const payload = makeCollectPaymentPayload();
      await mgr.acquire(s1, payload);
      const att = await mgr.beginAttempt(s1, payload);
      expect(att.ok).toBe(true);
      if (!att.ok) return;
      expect(mgr.markDefinitiveFailure(att.token, err)).toMatchObject({
        ok: false,
        reason: "uncertain_preserved",
      });
      expect(mgr.get(s1)?.status).toBe("uncertain");
      expect(mgr.get(s1)?.requestKey).toBe(att.token.requestKey);
    }

    // Legitimate definitive 404 responses (P0002 / PGRST202) still release cleanly on attempt #1.
    for (const err of [
      mapFeeDbError({ code: "P0002", message: "Not found" }, 404),
      mapFeeDbError({ code: "PGRST202", message: "Missing RPC" }, 404),
      mapFeeDbError({ code: "22023", message: "Invalid split amount" }, 400),
    ]) {
      expect(classifyIntentError(err)).toBe("definitive_failure");
      const storage = createFaultyStorage();
      const mgr = new FinancialIntentManager({ storage });
      const s1 = makeScope({ intentKey: slot1 });
      const payload = makeCollectPaymentPayload();
      await mgr.acquire(s1, payload);
      const att = await mgr.beginAttempt(s1, payload);
      expect(att.ok).toBe(true);
      if (!att.ok) return;
      expect(mgr.markDefinitiveFailure(att.token, err).ok).toBe(true);
      expect(mgr.get(s1)).toBeNull();
    }
  });

  // -------------------------------------------------------------------------
  // A22-H03 / A23-L02 / A23-M04 — Suspension, coordinators lifetime, managers
  // -------------------------------------------------------------------------

  it("A22-H03 & A23-L02: Auth 503 suspension vs teardown, and bounded coordinator registry lifetime", async () => {
    const storage = createFaultyStorage();
    const mgr = new FinancialIntentManager({ storage });
    // Empty unused coordinator must NOT stay pinned in activeCoordinators!
    const baselineCount = __getActiveCoordinatorCountForTest();
    new FinancialIntentManager({ storage: createFaultyStorage() });
    expect(__getActiveCoordinatorCountForTest()).toBe(baselineCount);

    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const payload = makeCollectPaymentPayload();

    await mgr.acquire(s1, payload);
    expect(__getActiveCoordinatorCountForTest()).toBeGreaterThan(baselineCount);
    const a1 = await mgr.beginAttempt(s1, payload);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    const epochBefore = getFinancialSessionState().sessionEpoch;
    suspendFinancialSession();
    expect(getFinancialSessionState().authState).toBe("suspended");
    expect(getFinancialSessionState().sessionEpoch).toBe(epochBefore);
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(false);
    expect(await mgr.acquire(s2, payload)).toMatchObject({
      ok: false,
      reason: "session_suspended",
    });
    expect(mgr.markUncertain(a1.token, { kind: "network" }).ok).toBe(true);

    activateFinancialSession(actorA, { workspaceVerified: true });
    expect(mgr.getHealth(actorA, instA).writeReady).toBe(true);
    expect(mgr.get(s1)?.requestKey).toBe(a1.token.requestKey);

    // Teardown releases active coordinator entries completely.
    invalidateFinancialSession(storage);
    expect(__getActiveCoordinatorCountForTest()).toBe(0);
    expect(storage.length).toBe(0);
    expect(mgr.markCommitted(a1.token)).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
  });

  it("A23-M04: duplicate begin across managers, changed payload, canonical timestamps, token epoch, reload & Web Locks", async () => {
    expect(isValidCanonicalTimestamp("2026-12-30T10:00:00.000Z")).toBe(true);
    expect(isValidCanonicalTimestamp("2026-02-30T00:00:00.000Z")).toBe(false);
    expect(isValidCanonicalTimestamp("2026-12-30T10:00:00Z")).toBe(false);
    expect(isValidCanonicalTimestamp("not-a-date")).toBe(false);

    const storage = createFaultyStorage();
    const mgr1 = new FinancialIntentManager({ storage });
    const mgr2 = new FinancialIntentManager({ storage });
    expect("reconcileAndClear" in mgr1).toBe(false);
    expect("clearScope" in mgr1).toBe(false);
    expect("clearAll" in mgr1).toBe(false);

    const s1 = makeScope({ intentKey: slot1 });
    const s2 = makeScope({ intentKey: slot2 });
    const payload = makeCollectPaymentPayload();
    await mgr1.acquire(s1, payload);
    const a1 = await mgr1.beginAttempt(s1, payload);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;

    // Duplicate begin across second manager sees already_in_flight.
    expect(await mgr2.beginAttempt(s1, payload)).toMatchObject({
      ok: false,
      reason: "already_in_flight",
    });

    // Missing runtime sessionEpoch rejected.
    expect(
      mgr1.markCommitted({
        ...a1.token,
        sessionEpoch: undefined,
      } as unknown as AttemptToken),
    ).toMatchObject({ ok: false, reason: "stale_token" });

    // Nested mutation during async hash leaves frozen snapshot intact & changed payload conflicts.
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
    const acq2 = await mgr1.acquire(s2, mutable);
    spyFreeze.mockRestore();
    expect(acq2.ok).toBe(true);
    if (!acq2.ok) return;
    expect(
      (acq2.snapshot as { p_splits: { amount_paise: number }[] }).p_splits[0]
        .amount_paise,
    ).toBe(50000);
    expect(Object.isFrozen(acq2.snapshot)).toBe(true);
    expect(await mgr1.beginAttempt(s2, mutable)).toMatchObject({
      ok: false,
      reason: "payload_conflict",
    });

    // Reload simulation upgrades in_flight (ver 2) -> uncertain (ver 3).
    __resetTabCoordinatorForReloadTest(storage);
    const recovered = mgr2.get(s1);
    expect(recovered?.status).toBe("uncertain");
    expect(recovered?.stateVersion).toBe(3);
    expect(recovered?.everUncertain).toBe(true);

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

    // Delayed beginAttempt aborted when actor switches during async hash.
    const spySwitch = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        activateFinancialSession(actorB, { workspaceVerified: true });
        return origDigest(alg, data);
      });
    expect(await mgr1.beginAttempt(s1, payload)).toMatchObject({
      ok: false,
      reason: "stale_session",
    });
    spySwitch.mockRestore();
    expect(mgr1.get(s1)).toBeNull();
  });
});

function slotScope(intentKey: string): FinancialIntentScope {
  return makeScope({ intentKey });
}
