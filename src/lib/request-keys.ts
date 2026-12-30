// ---------------------------------------------------------------------------
// Financial request-key & idempotency intent lifecycle (Step A2 / M4).
//
// Validated against fee_private.financial_idempotency_requests in:
//   - 20261229000700_fee_generation_foundation.sql (10 operations)
//   - 20261230000800_payment_ledger.sql (6 operations)
//
// Persistence choice: sessionStorage (tab-scoped, survives page reloads).
// Security & privacy:
//   - Only opaque metadata + SHA-256 hex payloadHash are stored.
//     Raw financial payloads (student names, phones, notes, amounts, bank
//     references) are NEVER written to storage.
//   - Keys are partitioned by actor UUID + institute UUID:
//       mfd.fin.intents.v1:<actorId>:<instituteId>
//   - Every read validates exact actorId, instituteId, schema version,
//     operation allowlist, requestKey syntax and SHA-256 digest format.
//   - No cross-account or cross-institute intent reuse is possible.
//
// Recovery boundaries (MUST be surfaced accurately in write UIs):
//   - sessionStorage survives reloads in the SAME tab only.
//   - It does NOT guarantee recovery across tab closure, browser restart,
//     private/incognito teardown, storage eviction, disabled storage, or
//     logout.
//   - An intent persisted as "in_flight" is recovered as "uncertain" after
//     reload because the server may have committed before the page died.
//   - NEVER silently generate a new requestKey for an unresolved intent.
//   - If local state is lost or remains uncertain, reconcile against
//     authoritative backend records (e.g. get_payment_history,
//     get_student_fee_charges, get_fee_configuration, fee_generation_runs)
//     before creating a fresh requestKey.
// ---------------------------------------------------------------------------

import type { FeeError } from "./fees-api";

export const FINANCIAL_OPERATIONS = [
  "upsert_fee_category",
  "upsert_billing_settings",
  "set_late_fee_policy",
  "upsert_fee_rule",
  "create_student_concession",
  "set_student_concession_status",
  "create_one_time_charge",
  "execute_monthly_fee_generation",
  "grant_fee_waiver",
  "grant_late_fee_waiver",
  "upsert_institute_receipt_profile",
  "collect_payment",
  "request_payment_correction",
  "reverse_payment",
  "resolve_payment_correction",
  "approve_payment_refund",
] as const;

export type FinancialOperation = (typeof FINANCIAL_OPERATIONS)[number];

const OPERATION_SET = new Set<string>(FINANCIAL_OPERATIONS);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_KEY_RE = /^\S{8,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const INTENT_KEY_RE = /^[\x21-\x7e]{1,128}$/;

export const INTENT_STORAGE_PREFIX = "mfd.fin.intents.v1:";
const INTENT_SCHEMA_VERSION = 1 as const;

export type IntentStatus = "pending" | "in_flight" | "uncertain";

export type FinancialIntentScope = {
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  /** Opaque non-PII slot ID distinguishing simultaneous intents of the same op. */
  intentKey: string;
};

export type FinancialIntentRecord = {
  schemaVersion: typeof INTENT_SCHEMA_VERSION;
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  intentKey: string;
  requestKey: string;
  payloadHash: string;
  status: IntentStatus;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
  lastErrorKind?: FeeError["kind"];
  lastErrorCode?: string;
};

type PersistedEnvelope = {
  schemaVersion: typeof INTENT_SCHEMA_VERSION;
  actorId: string;
  instituteId: string;
  intents: FinancialIntentRecord[];
};

export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

export type IntentPersistenceHealth = {
  persistenceMode: "session" | "memory_only";
  storageAvailable: boolean;
  warning: string | null;
};

export type AcquireIntentResult =
  | {
      ok: true;
      reused: boolean;
      intent: Readonly<FinancialIntentRecord>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason: "invalid_scope" | "payload_conflict";
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type BeginAttemptResult =
  | {
      ok: true;
      intent: Readonly<FinancialIntentRecord>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason: "missing_intent" | "already_in_flight" | "payload_conflict";
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type IntentOutcomeDisposition =
  "committed" | "definitive_failure" | "conflict_needs_reconcile" | "uncertain";

export function isValidRequestKey(key: unknown): key is string {
  return typeof key === "string" && REQUEST_KEY_RE.test(key);
}

export function createRequestKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string" || !UUID_RE.test(value)) return null;
  return value.toLowerCase();
}

function isValidOperation(value: unknown): value is FinancialOperation {
  return typeof value === "string" && OPERATION_SET.has(value);
}

function isValidIntentKey(value: unknown): value is string {
  return typeof value === "string" && INTENT_KEY_RE.test(value);
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms);
}

function storageBucketKey(actorId: string, instituteId: string): string {
  return `${INTENT_STORAGE_PREFIX}${actorId}:${instituteId}`;
}

function slotKey(operation: FinancialOperation, intentKey: string): string {
  return `${operation}::${intentKey}`;
}

function freezeCopy(
  record: FinancialIntentRecord,
): Readonly<FinancialIntentRecord> {
  return Object.freeze({ ...record });
}

function normalizeScope(
  scope: FinancialIntentScope,
): { ok: true; value: FinancialIntentScope } | { ok: false; message: string } {
  const actorId = normalizeUuid(scope.actorId);
  if (!actorId) {
    return {
      ok: false,
      message: "Authenticated actor ID must be a valid UUID.",
    };
  }
  const instituteId = normalizeUuid(scope.instituteId);
  if (!instituteId) {
    return { ok: false, message: "Institute ID must be a valid UUID." };
  }
  if (!isValidOperation(scope.operation)) {
    return {
      ok: false,
      message: "Unsupported financial operation for idempotency tracking.",
    };
  }
  if (!isValidIntentKey(scope.intentKey)) {
    return {
      ok: false,
      message:
        "Intent key must be 1–128 printable ASCII characters without spaces.",
    };
  }
  return {
    ok: true,
    value: {
      actorId,
      instituteId,
      operation: scope.operation,
      intentKey: scope.intentKey,
    },
  };
}

// ---------------------------------------------------------------------------
// Canonical JSON serialization & SHA-256 payload fingerprinting
// ---------------------------------------------------------------------------

function serializeCanonical(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value);
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("Non-finite numbers cannot be fingerprinted.");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (t !== "object") {
    throw new TypeError(`Unsupported value type in payload: ${t}`);
  }
  const obj = value as object;
  if (seen.has(obj)) {
    throw new TypeError("Circular references cannot be fingerprinted.");
  }
  seen.add(obj);
  try {
    if (Array.isArray(value)) {
      const items = value.map((item) => {
        if (item === undefined) {
          throw new TypeError(
            "Array elements must not be undefined; use null explicitly.",
          );
        }
        return serializeCanonical(item, seen);
      });
      return `[${items.join(",")}]`;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(
        "Only plain objects, arrays and JSON primitives may be fingerprinted.",
      );
    }
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec)
      .filter((k) => rec[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const pairs = keys.map(
      (k) => `${JSON.stringify(k)}:${serializeCanonical(rec[k], seen)}`,
    );
    return `{${pairs.join(",")}}`;
  } finally {
    seen.delete(obj);
  }
}

export function canonicalizePayload(payload: unknown): string {
  if (payload === undefined) {
    throw new TypeError("Payload must not be undefined.");
  }
  return serializeCanonical(payload, new Set());
}

export async function fingerprintPayload(
  operation: FinancialOperation,
  payload: unknown,
): Promise<string> {
  if (!isValidOperation(operation)) {
    throw new TypeError("Unsupported financial operation for fingerprinting.");
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto SHA-256 is unavailable in this environment.");
  }
  const canonical = `${operation}:${canonicalizePayload(payload)}`;
  const bytes = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// ---------------------------------------------------------------------------
// Error disposition helper (decides whether an intent may safely be cleared)
// ---------------------------------------------------------------------------

/**
 * Classifies a normalized RPC error for idempotency intent lifecycle safety.
 *
 * - "definitive_failure": safe to release the intent ONLY when the server
 *   definitively rejected the transaction without committing.
 * - "conflict_needs_reconcile": SQLSTATE 22023 indicating the same request key
 *   was already recorded with a different payload; inspect backend records
 *   before clearing.
 * - "uncertain": network/timeout/abort/5xx/lock-conflict/malformed response —
 *   the server MAY have committed. Keep the intent & frozen request key!
 */
export function classifyIntentError(err: FeeError): IntentOutcomeDisposition {
  if (err.code === "22023") {
    // Explicit false means server returned a non-idempotency parameter error.
    // Undefined or true fails closed to reconciliation to prevent duplicate writes.
    if (err.idempotencyConflict === false) {
      return "definitive_failure";
    }
    return "conflict_needs_reconcile";
  }
  if (
    err.kind === "auth_invalid" ||
    err.kind === "permission_denied" ||
    err.kind === "stale_preview" ||
    err.kind === "validation" ||
    err.kind === "not_found" ||
    err.kind === "missing_migration"
  ) {
    return "definitive_failure";
  }
  return "uncertain";
}

// ---------------------------------------------------------------------------
// Storage adapter helpers (graceful fallback when sessionStorage fails)
// ---------------------------------------------------------------------------

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isValidPersistedRecord(
  raw: unknown,
  expectedActorId: string,
  expectedInstituteId: string,
): raw is FinancialIntentRecord {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  if (r.schemaVersion !== INTENT_SCHEMA_VERSION) return false;
  if (normalizeUuid(r.actorId) !== expectedActorId) return false;
  if (normalizeUuid(r.instituteId) !== expectedInstituteId) return false;
  if (!isValidOperation(r.operation)) return false;
  if (!isValidIntentKey(r.intentKey)) return false;
  if (!isValidRequestKey(r.requestKey)) return false;
  if (typeof r.payloadHash !== "string" || !SHA256_HEX_RE.test(r.payloadHash)) {
    return false;
  }
  if (
    r.status !== "pending" &&
    r.status !== "in_flight" &&
    r.status !== "uncertain"
  ) {
    return false;
  }
  if (
    typeof r.attemptCount !== "number" ||
    !Number.isInteger(r.attemptCount) ||
    r.attemptCount < 0
  ) {
    return false;
  }
  if (!isValidIsoTimestamp(r.createdAt) || !isValidIsoTimestamp(r.updatedAt)) {
    return false;
  }
  return true;
}

/**
 * Purges ALL persisted MyFeeDesk financial intents across all actors and
 * institutes. Call on logout and forced auth-invalidation sign-out.
 */
export function clearAllPersistedFinancialIntents(
  storage: StorageLike | null = defaultSessionStorage(),
): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(INTENT_STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {
    // Storage may be blocked/read-only during teardown; never throw on logout.
  }
}

// ---------------------------------------------------------------------------
// FinancialIntentManager (multi-slot, actor+institute-bound, reload-safe)
// ---------------------------------------------------------------------------

export class FinancialIntentManager {
  private readonly storage: StorageLike | null;
  private readonly now: () => Date;
  private readonly buckets = new Map<
    string,
    Map<string, FinancialIntentRecord>
  >();
  private readonly loadedBuckets = new Set<string>();
  private storageWarning: string | null = null;
  private storageUsable: boolean;

  constructor(options?: { storage?: StorageLike | null; now?: () => Date }) {
    this.storage =
      options && "storage" in options
        ? (options.storage ?? null)
        : defaultSessionStorage();
    this.now = options?.now ?? (() => new Date());
    this.storageUsable = this.storage !== null;
    if (!this.storageUsable) {
      this.storageWarning =
        "Session recovery storage is unavailable. Keep this tab open until financial actions are confirmed.";
    }
  }

  getHealth(): IntentPersistenceHealth {
    return {
      persistenceMode: this.storageUsable ? "session" : "memory_only",
      storageAvailable: this.storageUsable,
      warning: this.storageWarning,
    };
  }

  private markStorageFailure(message: string): void {
    this.storageUsable = false;
    this.storageWarning = message;
  }

  private ensureBucketLoaded(
    actorId: string,
    instituteId: string,
  ): Map<string, FinancialIntentRecord> {
    const bucketKey = storageBucketKey(actorId, instituteId);
    let bucket = this.buckets.get(bucketKey);
    if (bucket && this.loadedBuckets.has(bucketKey)) {
      return bucket;
    }
    bucket = bucket ?? new Map<string, FinancialIntentRecord>();
    this.buckets.set(bucketKey, bucket);
    this.loadedBuckets.add(bucketKey);

    if (!this.storage) return bucket;

    try {
      const rawText = this.storage.getItem(bucketKey);
      if (!rawText) return bucket;
      const parsed: unknown = JSON.parse(rawText);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        (parsed as Partial<PersistedEnvelope>).schemaVersion !==
          INTENT_SCHEMA_VERSION ||
        normalizeUuid((parsed as Partial<PersistedEnvelope>).actorId) !==
          actorId ||
        normalizeUuid((parsed as Partial<PersistedEnvelope>).instituteId) !==
          instituteId ||
        !Array.isArray((parsed as Partial<PersistedEnvelope>).intents)
      ) {
        // Corrupt or mismatched envelope: discard safely, do NOT reuse.
        this.storage.removeItem(bucketKey);
        this.storageWarning =
          "Corrupted pending-request metadata was cleared. Verify recent records before retrying any financial action.";
        return bucket;
      }

      let recoveredUncertain = false;
      for (const item of (parsed as PersistedEnvelope).intents) {
        if (!isValidPersistedRecord(item, actorId, instituteId)) {
          continue;
        }
        // Any intent left "in_flight" across a reload may have committed on the
        // server before the page exited. Recover it as "uncertain" so it keeps
        // its original requestKey and requires safe retry or reconciliation.
        const recovered: FinancialIntentRecord =
          item.status === "in_flight"
            ? {
                ...item,
                actorId,
                instituteId,
                status: "uncertain",
              }
            : { ...item, actorId, instituteId };
        if (item.status === "in_flight") recoveredUncertain = true;
        bucket.set(
          slotKey(recovered.operation, recovered.intentKey),
          recovered,
        );
      }

      if (recoveredUncertain) {
        this.persistBucket(actorId, instituteId, bucket);
      }
    } catch {
      this.markStorageFailure(
        "Session recovery storage could not be read. Keep this tab open and verify recent records before retrying.",
      );
    }

    return bucket;
  }

  private persistBucket(
    actorId: string,
    instituteId: string,
    bucket: Map<string, FinancialIntentRecord>,
  ): void {
    if (!this.storage) return;
    const bucketKey = storageBucketKey(actorId, instituteId);
    try {
      if (bucket.size === 0) {
        this.storage.removeItem(bucketKey);
        return;
      }
      const envelope: PersistedEnvelope = {
        schemaVersion: INTENT_SCHEMA_VERSION,
        actorId,
        instituteId,
        intents: Array.from(bucket.values()),
      };
      this.storage.setItem(bucketKey, JSON.stringify(envelope));
      this.storageUsable = true;
      this.storageWarning = null;
    } catch {
      this.markStorageFailure(
        "Session recovery storage could not be saved. Keep this tab open until financial actions are confirmed.",
      );
    }
  }

  /**
   * Acquires or reuses a frozen request key for a logical financial intent.
   *
   * - Same scope + same payloadHash -> returns existing frozen requestKey.
   * - Same scope + different payloadHash while unresolved -> returns
   *   `payload_conflict` and NEVER silently mints a new requestKey.
   */
  async acquire(
    scope: FinancialIntentScope,
    payload: unknown,
  ): Promise<AcquireIntentResult> {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) {
      return {
        ok: false,
        reason: "invalid_scope",
        message: normalized.message,
      };
    }
    const s = normalized.value;
    const payloadHash = await fingerprintPayload(s.operation, payload);
    const bucket = this.ensureBucketLoaded(s.actorId, s.instituteId);
    const sk = slotKey(s.operation, s.intentKey);
    const existing = bucket.get(sk);

    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        return {
          ok: false,
          reason: "payload_conflict",
          message:
            "A previous request for this action has not been confirmed yet. Retry the original request or check recent records before changing details.",
          existing: freezeCopy(existing),
        };
      }
      return {
        ok: true,
        reused: true,
        intent: freezeCopy(existing),
        health: this.getHealth(),
      };
    }

    const ts = this.now().toISOString();
    const record: FinancialIntentRecord = {
      schemaVersion: INTENT_SCHEMA_VERSION,
      actorId: s.actorId,
      instituteId: s.instituteId,
      operation: s.operation,
      intentKey: s.intentKey,
      requestKey: createRequestKey(),
      payloadHash,
      status: "pending",
      attemptCount: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    bucket.set(sk, record);
    this.persistBucket(s.actorId, s.instituteId, bucket);
    return {
      ok: true,
      reused: false,
      intent: freezeCopy(record),
      health: this.getHealth(),
    };
  }

  /**
   * Marks an intent as `in_flight` right before calling the RPC.
   * Rejects duplicate clicks while already `in_flight` and rejects any payload
   * whose canonical SHA-256 differs from the frozen intent.
   */
  async beginAttempt(
    scope: FinancialIntentScope,
    payload: unknown,
  ): Promise<BeginAttemptResult> {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) {
      return {
        ok: false,
        reason: "missing_intent",
        message: normalized.message,
      };
    }
    const s = normalized.value;
    const payloadHash = await fingerprintPayload(s.operation, payload);
    const bucket = this.ensureBucketLoaded(s.actorId, s.instituteId);
    const sk = slotKey(s.operation, s.intentKey);
    const existing = bucket.get(sk);

    if (!existing) {
      return {
        ok: false,
        reason: "missing_intent",
        message: "No prepared request key exists for this action.",
      };
    }
    if (existing.payloadHash !== payloadHash) {
      return {
        ok: false,
        reason: "payload_conflict",
        message:
          "Request details changed from the pending attempt. Do not reuse this request key.",
        existing: freezeCopy(existing),
      };
    }
    if (existing.status === "in_flight") {
      return {
        ok: false,
        reason: "already_in_flight",
        message:
          "This request is already being submitted. Wait for confirmation before trying again.",
        existing: freezeCopy(existing),
      };
    }

    const updated: FinancialIntentRecord = {
      ...existing,
      status: "in_flight",
      attemptCount: existing.attemptCount + 1,
      updatedAt: this.now().toISOString(),
    };
    bucket.set(sk, updated);
    this.persistBucket(s.actorId, s.instituteId, bucket);
    return {
      ok: true,
      intent: freezeCopy(updated),
      health: this.getHealth(),
    };
  }

  /**
   * Transitions an intent to `uncertain` after network/timeout/5xx/abort so
   * its requestKey remains frozen until safely retried or reconciled.
   */
  markUncertain(
    scope: FinancialIntentScope,
    error?: Pick<FeeError, "kind" | "code">,
  ): Readonly<FinancialIntentRecord> | null {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return null;
    const s = normalized.value;
    const bucket = this.ensureBucketLoaded(s.actorId, s.instituteId);
    const sk = slotKey(s.operation, s.intentKey);
    const existing = bucket.get(sk);
    if (!existing) return null;

    const updated: FinancialIntentRecord = {
      ...existing,
      status: "uncertain",
      updatedAt: this.now().toISOString(),
      ...(error?.kind ? { lastErrorKind: error.kind } : {}),
      ...(error?.code ? { lastErrorCode: error.code } : {}),
    };
    bucket.set(sk, updated);
    this.persistBucket(s.actorId, s.instituteId, bucket);
    return freezeCopy(updated);
  }

  /**
   * Clears an intent ONLY after confirmed server commit (including replay).
   */
  markCommitted(scope: FinancialIntentScope): boolean {
    return this.deleteSlot(scope);
  }

  /**
   * Clears an intent ONLY after a definitive non-committing server rejection
   * or after explicit operator reconciliation against authoritative records.
   */
  markDefinitiveFailure(scope: FinancialIntentScope): boolean {
    return this.deleteSlot(scope);
  }

  /**
   * Releases an uncertain intent ONLY when the caller explicitly confirms
   * backend records were checked and verified.
   */
  reconcileAndClear(
    scope: FinancialIntentScope,
    options: { verifiedAuthoritativeBackend: true },
  ): boolean {
    if (!options?.verifiedAuthoritativeBackend) return false;
    return this.deleteSlot(scope);
  }

  private deleteSlot(scope: FinancialIntentScope): boolean {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return false;
    const s = normalized.value;
    const bucket = this.ensureBucketLoaded(s.actorId, s.instituteId);
    const sk = slotKey(s.operation, s.intentKey);
    const removed = bucket.delete(sk);
    if (removed) {
      this.persistBucket(s.actorId, s.instituteId, bucket);
    }
    return removed;
  }

  get(scope: FinancialIntentScope): Readonly<FinancialIntentRecord> | null {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return null;
    const s = normalized.value;
    const bucket = this.ensureBucketLoaded(s.actorId, s.instituteId);
    const existing = bucket.get(slotKey(s.operation, s.intentKey));
    return existing ? freezeCopy(existing) : null;
  }

  listForInstitute(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    const a = normalizeUuid(actorId);
    const i = normalizeUuid(instituteId);
    if (!a || !i) return [];
    const bucket = this.ensureBucketLoaded(a, i);
    return Array.from(bucket.values()).map(freezeCopy);
  }

  listUncertain(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    return this.listForInstitute(actorId, instituteId).filter(
      (item) => item.status === "uncertain",
    );
  }

  /**
   * Clears in-memory and persisted intents for a single actor+institute pair.
   */
  clearScope(actorId: string, instituteId: string): void {
    const a = normalizeUuid(actorId);
    const i = normalizeUuid(instituteId);
    if (!a || !i) return;
    const bucketKey = storageBucketKey(a, i);
    this.buckets.delete(bucketKey);
    this.loadedBuckets.delete(bucketKey);
    if (this.storage) {
      try {
        this.storage.removeItem(bucketKey);
      } catch {
        this.markStorageFailure(
          "Session recovery storage could not be cleared cleanly.",
        );
      }
    }
  }

  /**
   * Clears ALL in-memory and persisted intents across every actor/institute.
   * Call on logout and forced session invalidation.
   */
  clearAll(): void {
    this.buckets.clear();
    this.loadedBuckets.clear();
    clearAllPersistedFinancialIntents(this.storage);
  }
}
