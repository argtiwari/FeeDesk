import { describe, expect, it } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  canonicalizePayload,
  classifyIntentError,
  clearAllPersistedFinancialIntents,
  createRequestKey,
  fingerprintPayload,
  isValidRequestKey,
  type FinancialIntentScope,
  type StorageLike,
} from "./request-keys";
import { mapFeeDbError } from "./fees-api";

const actorA = "05b8fbf5-d40b-49c1-a8c2-554dd5c4e902";
const actorB = "99b8fbf5-d40b-49c1-a8c2-554dd5c4e999";
const instA = "af7c5a3d-3971-4a67-a430-e6315730c085";
const instB = "b99c5a3d-3971-4a67-a430-e6315730c099";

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
    intentKey: "student-slot-1",
    ...overrides,
  };
}

describe("request-keys (Step A2 / M4 financial intent lifecycle)", () => {
  it("matches all 16 SQL financial idempotency operations", () => {
    expect(FINANCIAL_OPERATIONS).toHaveLength(16);
    expect(FINANCIAL_OPERATIONS).toContain("upsert_fee_category");
    expect(FINANCIAL_OPERATIONS).toContain("execute_monthly_fee_generation");
    expect(FINANCIAL_OPERATIONS).toContain("collect_payment");
    expect(FINANCIAL_OPERATIONS).toContain("reverse_payment");
    expect(FINANCIAL_OPERATIONS).toContain("approve_payment_refund");
    expect(FINANCIAL_OPERATIONS).toContain("upsert_institute_receipt_profile");
  });

  it("validates request keys against SQL constraints (8-128 non-whitespace)", () => {
    const k = createRequestKey();
    expect(isValidRequestKey(k)).toBe(true);
    expect(isValidRequestKey("short")).toBe(false);
    expect(isValidRequestKey("has space inside")).toBe(false);
    expect(isValidRequestKey("a".repeat(129))).toBe(false);
    expect(isValidRequestKey("a".repeat(128))).toBe(true);
    expect(isValidRequestKey(null)).toBe(false);
  });

  it("canonicalizes and hashes payloads deterministically regardless of key order", async () => {
    const p1 = { b: 2, a: 1, nested: { z: true, y: -0 }, undef: undefined };
    const p2 = { nested: { y: 0, z: true }, a: 1, b: 2 };
    expect(canonicalizePayload(p1)).toBe(canonicalizePayload(p2));

    const h1 = await fingerprintPayload("collect_payment", p1);
    const h2 = await fingerprintPayload("collect_payment", p2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);

    const hOtherOp = await fingerprintPayload("reverse_payment", p2);
    expect(hOtherOp).not.toBe(h1);

    const hOtherArr = await fingerprintPayload("collect_payment", [1, 2]);
    const hReversedArr = await fingerprintPayload("collect_payment", [2, 1]);
    expect(hOtherArr).not.toBe(hReversedArr);

    expect(() => canonicalizePayload(undefined)).toThrow();
    expect(() => canonicalizePayload({ bad: Number.NaN })).toThrow();
    expect(() =>
      canonicalizePayload({ bad: Number.POSITIVE_INFINITY }),
    ).toThrow();
    expect(() => canonicalizePayload({ bad: 10n })).toThrow();
    expect(() => canonicalizePayload([undefined])).toThrow();
    expect(() => canonicalizePayload({ fn: () => 1 })).toThrow();
    const circ: Record<string, unknown> = {};
    circ.self = circ;
    expect(() => canonicalizePayload(circ)).toThrow();
  });

  it("binds intents strictly by actor, institute, operation and slot (no reuse across boundaries)", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });

    const payload = { amount_paise: 150000, method: "upi" };
    const sA1 = makeScope();
    const sA2 = makeScope({ instituteId: instB });
    const sB1 = makeScope({ actorId: actorB });
    const sOp = makeScope({ operation: "reverse_payment" });
    const sSlot2 = makeScope({ intentKey: "student-slot-2" });

    const rA1 = await mgr.acquire(sA1, payload);
    const rA2 = await mgr.acquire(sA2, payload);
    const rB1 = await mgr.acquire(sB1, payload);
    const rOp = await mgr.acquire(sOp, payload);
    const rSlot2 = await mgr.acquire(sSlot2, payload);

    expect(rA1.ok && rA2.ok && rB1.ok && rOp.ok && rSlot2.ok).toBe(true);
    if (!rA1.ok || !rA2.ok || !rB1.ok || !rOp.ok || !rSlot2.ok) return;

    const keys = new Set([
      rA1.intent.requestKey,
      rA2.intent.requestKey,
      rB1.intent.requestKey,
      rOp.intent.requestKey,
      rSlot2.intent.requestKey,
    ]);
    expect(keys.size).toBe(5);

    // Multiple simultaneous intents coexist in the same actor+institute bucket.
    expect(mgr.listForInstitute(actorA, instA)).toHaveLength(3);
    expect(mgr.listForInstitute(actorA, instB)).toHaveLength(1);
    expect(mgr.listForInstitute(actorB, instA)).toHaveLength(1);
  });

  it("reuses exact requestKey on identical retries and rejects changed payloads without minting a new key", async () => {
    const storage = createMemoryStorage();
    const mgr = new FinancialIntentManager({ storage });
    const scope = makeScope();

    const first = await mgr.acquire(scope, { amount_paise: 100000, note: "A" });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.reused).toBe(false);

    const retry = await mgr.acquire(scope, { note: "A", amount_paise: 100000 });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.reused).toBe(true);
    expect(retry.intent.requestKey).toBe(first.intent.requestKey);

    const changed = await mgr.acquire(scope, {
      amount_paise: 120000,
      note: "A",
    });
    expect(changed.ok).toBe(false);
    if (!changed.ok) {
      expect(changed.reason).toBe("payload_conflict");
      expect(changed.existing?.requestKey).toBe(first.intent.requestKey);
    }

    // Stored record remains intact and unchanged.
    expect(mgr.get(scope)?.requestKey).toBe(first.intent.requestKey);
  });

  it("blocks duplicate in-flight submission and recovers in-flight intents as uncertain after reload", async () => {
    const storage = createMemoryStorage();
    const scope = makeScope();
    const payload = {
      student_name: "Aarav Secret",
      mobile: "9876543210",
      amount_paise: 250000,
      note: "Private bank ref UTR123456",
    };

    const mgr1 = new FinancialIntentManager({ storage });
    const acquired = await mgr1.acquire(scope, payload);
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    const begin1 = await mgr1.beginAttempt(scope, payload);
    expect(begin1.ok).toBe(true);
    if (!begin1.ok) return;
    expect(begin1.intent.status).toBe("in_flight");
    expect(begin1.intent.attemptCount).toBe(1);

    // Duplicate click while in_flight is blocked.
    const dup = await mgr1.beginAttempt(scope, payload);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.reason).toBe("already_in_flight");

    // Verify ZERO sensitive payload fields are written to sessionStorage.
    const persistedRaw = JSON.stringify(storage.dump());
    expect(persistedRaw).not.toContain("Aarav Secret");
    expect(persistedRaw).not.toContain("9876543210");
    expect(persistedRaw).not.toContain("250000");
    expect(persistedRaw).not.toContain("UTR123456");
    expect(persistedRaw).toContain(acquired.intent.requestKey);
    expect(persistedRaw).toContain(acquired.intent.payloadHash);

    // Simulate reload with a brand-new manager over the same sessionStorage.
    const mgr2 = new FinancialIntentManager({ storage });
    const recovered = mgr2.get(scope);
    expect(recovered).not.toBeNull();
    expect(recovered?.status).toBe("uncertain");
    expect(recovered?.requestKey).toBe(acquired.intent.requestKey);
    expect(recovered?.attemptCount).toBe(1);
    expect(mgr2.listUncertain(actorA, instA)).toHaveLength(1);

    // Retrying with identical payload keeps the exact same requestKey.
    const retry = await mgr2.beginAttempt(scope, payload);
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.intent.requestKey).toBe(acquired.intent.requestKey);
    expect(retry.intent.attemptCount).toBe(2);

    // Changing payload while uncertain is still blocked.
    const changed = await mgr2.beginAttempt(scope, {
      ...payload,
      amount_paise: 300000,
    });
    expect(changed.ok).toBe(false);
    if (!changed.ok) expect(changed.reason).toBe("payload_conflict");

    // Mark uncertain on network drop, then clear only after explicit reconciliation.
    const unc = mgr2.markUncertain(scope, { kind: "network" });
    expect(unc?.status).toBe("uncertain");
    expect(
      mgr2.reconcileAndClear(scope, { verifiedAuthoritativeBackend: true }),
    ).toBe(true);
    expect(mgr2.get(scope)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("classifies errors conservatively so uncertain or idempotency-conflict outcomes keep requestKey", () => {
    expect(classifyIntentError(mapFeeDbError({ code: "40001" }))).toBe(
      "definitive_failure",
    );
    expect(classifyIntentError(mapFeeDbError({}, 401))).toBe(
      "definitive_failure",
    );
    expect(classifyIntentError(mapFeeDbError({}, 403))).toBe(
      "definitive_failure",
    );
    expect(
      classifyIntentError(
        mapFeeDbError({ code: "22023", message: "Invalid split amount" }),
      ),
    ).toBe("definitive_failure");
    expect(
      classifyIntentError(
        mapFeeDbError({
          code: "22023",
          message: "Idempotency key reused with conflicting payload",
        }),
      ),
    ).toBe("conflict_needs_reconcile");
    expect(
      classifyIntentError({
        kind: "validation",
        code: "22023",
        message: "Stripped error",
      }),
    ).toBe("conflict_needs_reconcile");
    expect(
      classifyIntentError(mapFeeDbError({ message: "Failed to fetch" })),
    ).toBe("uncertain");
    expect(classifyIntentError(mapFeeDbError({ code: "55P03" }))).toBe(
      "uncertain",
    );
    expect(classifyIntentError(mapFeeDbError({}, 500))).toBe("uncertain");
  });

  it("degrades safely to memory_only when storage is unavailable, throws, or contains corrupt data", async () => {
    // 1. Unavailable storage (null)
    const noStore = new FinancialIntentManager({ storage: null });
    expect(noStore.getHealth().persistenceMode).toBe("memory_only");
    expect(noStore.getHealth().warning).toBeTruthy();
    const s1 = await noStore.acquire(makeScope(), { x: 1 });
    expect(s1.ok).toBe(true);

    // 2. Throwing storage (QuotaExceededError / SecurityError)
    const throwingStorage: StorageLike = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    const safeMgr = new FinancialIntentManager({ storage: throwingStorage });
    const s2 = await safeMgr.acquire(makeScope(), { x: 2 });
    expect(s2.ok).toBe(true);
    expect(safeMgr.getHealth().persistenceMode).toBe("memory_only");
    expect(safeMgr.getHealth().storageAvailable).toBe(false);
    expect(safeMgr.getHealth().warning).toBeTruthy();

    // 3. Corrupt / mismatched envelope cleared safely without reusing bad data
    const corrupt = createMemoryStorage();
    const key = `${INTENT_STORAGE_PREFIX}${actorA}:${instA}`;
    corrupt.setItem(key, "{not valid json");
    const mgrCorrupt = new FinancialIntentManager({ storage: corrupt });
    expect(mgrCorrupt.listForInstitute(actorA, instA)).toEqual([]);
    expect(mgrCorrupt.getHealth().warning).toBeTruthy();

    // 4. Cross-actor envelope tampered into actorA's bucket is discarded
    corrupt.setItem(
      key,
      JSON.stringify({
        schemaVersion: 1,
        actorId: actorB,
        instituteId: instA,
        intents: [],
      }),
    );
    const mgrTampered = new FinancialIntentManager({ storage: corrupt });
    expect(mgrTampered.listForInstitute(actorA, instA)).toEqual([]);
    expect(corrupt.getItem(key)).toBeNull();
  });

  it("clears only target scope or all financial buckets while preserving unrelated sessionStorage keys", async () => {
    const storage = createMemoryStorage();
    storage.setItem("unrelated.key", "keep-me");
    const mgr = new FinancialIntentManager({ storage });

    await mgr.acquire(makeScope({ instituteId: instA }), { a: 1 });
    await mgr.acquire(makeScope({ instituteId: instB }), { b: 2 });
    await mgr.acquire(makeScope({ actorId: actorB, instituteId: instA }), {
      c: 3,
    });

    mgr.clearScope(actorA, instA);
    expect(mgr.listForInstitute(actorA, instA)).toHaveLength(0);
    expect(mgr.listForInstitute(actorA, instB)).toHaveLength(1);
    expect(mgr.listForInstitute(actorB, instA)).toHaveLength(1);

    clearAllPersistedFinancialIntents(storage);
    expect(storage.getItem("unrelated.key")).toBe("keep-me");
    expect(
      Object.keys(storage.dump()).filter((k) =>
        k.startsWith(INTENT_STORAGE_PREFIX),
      ),
    ).toHaveLength(0);
  });

  it("rejects invalid UUID scopes and whitespace/oversized intent keys", async () => {
    const mgr = new FinancialIntentManager({ storage: createMemoryStorage() });
    const badActor = await mgr.acquire(makeScope({ actorId: "not-a-uuid" }), {
      a: 1,
    });
    expect(badActor.ok).toBe(false);
    if (!badActor.ok) expect(badActor.reason).toBe("invalid_scope");

    const badSlot = await mgr.acquire(makeScope({ intentKey: "has space" }), {
      a: 1,
    });
    expect(badSlot.ok).toBe(false);
  });
});
