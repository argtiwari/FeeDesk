// ---------------------------------------------------------------------------
// Financial request-key & idempotency intent lifecycle (Step A2.3 / M4).
//
// Authoritative state ownership (single source per browser tab + storage):
//   1. Session eligibility (module-level):
//      - authState: "inactive" | "suspended" | "active"
//      - activeActorId: UUID | null
//      - sessionEpoch: monotonic safe integer (changes on logout / actor switch)
//      Suspension (temporary 503/network/re-verification) blocks NEW writes
//      while preserving recoverable metadata and allowing in-flight attempts
//      of the SAME actor/epoch to record their outcome safely.
//      Teardown (confirmed logout / 401 / 403 / expiry / revoked workspace /
//      password change / global sign-out / account switch) increments epoch,
//      clears tab memory, and purges client metadata. It does NOT settle or
//      recover any database transaction.
//   2. Tab intent coordinator (WeakMap<StorageLike, TabCoordinator>):
//      ALL FinancialIntentManager instances sharing the same StorageLike
//      share ONE authoritative in-memory coordinator (intents, dirty flags,
//      tombstones, corrupted buckets). Independent mock storages in unit
//      tests stay completely isolated.
//   3. Durable backing store (sessionStorage):
//      Same-tab reload recovery only. Does NOT survive tab closure, browser
//      restart, incognito teardown, eviction, or logout.
//
// Legal state machine per (actorId, instituteId, operation, intentKey):
//   ABSENT      --acquire-->                PENDING    (count=0, ver=1, attemptId=null, everUncertain=false)
//   PENDING     --beginAttempt-->           IN_FLIGHT  (count=1, ver=2, attemptId=uuid, everUncertain=false)
//   IN_FLIGHT   --markCommitted-->          ABSENT     (server confirmed commit/replay)
//   IN_FLIGHT   --markDefinitiveFailure*--> ABSENT     (*only if count=1, !everUncertain, strict definitive error)
//   IN_FLIGHT   --markUncertain / reload--> UNCERTAIN  (count=k, ver=2k+1, attemptId=uuid, everUncertain=true)
//   UNCERTAIN   --beginAttempt-->           IN_FLIGHT  (count=k+1, ver=2(k+1), attemptId=newUuid, everUncertain=true)
//
// Closed-form reachable-state invariants:
//   - pending:   attemptCount === 0 && stateVersion === 1 && attemptId === null && !everUncertain && !lastError*
//   - in_flight: attemptCount >= 1 && stateVersion === attemptCount * 2 && isValidGeneratedKey(attemptId)
//                && everUncertain === (attemptCount > 1)
//   - uncertain: attemptCount >= 1 && stateVersion === attemptCount * 2 + 1 && isValidGeneratedKey(attemptId)
//                && everUncertain === true
//   - Note: client-side storage cannot independently authenticate arbitrary
//     data after complete loss of trusted tab memory; backend authority is
//     required for authoritative reconciliation.
//
// Backend ownership boundary:
//   - Human backend engineer owns H1 (fee_rules.note), authoritative request-key
//     outcome lookup, lost-key reconciliation, cross-device duplicate-payment
//     protection, live PostgreSQL commit-loss tests, and hosted DB/DR verification.
//   - Operation-specific SQL parameter adapters belong in Phase 06C PRs.
// ---------------------------------------------------------------------------

import type { FeeError, FeeErrorKind } from "./fees-api";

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

export type AuthLifecycleState = "inactive" | "suspended" | "active";
export type IntentStatus = "pending" | "in_flight" | "uncertain";

const OPERATION_SET = new Set<string>(FINANCIAL_OPERATIONS);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_KEY_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/;
const SQL_REQUEST_KEY_RE = /^\S{8,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const CANONICAL_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const INTENT_STORAGE_PREFIX = "mfd.fin.intents.v1:";
const INTENT_SCHEMA_VERSION = 1 as const;

const ALLOWED_ENVELOPE_KEYS = new Set([
  "schemaVersion",
  "actorId",
  "instituteId",
  "intents",
]);
const ALLOWED_RECORD_KEYS = new Set([
  "schemaVersion",
  "actorId",
  "instituteId",
  "operation",
  "intentKey",
  "intentId",
  "requestKey",
  "payloadHash",
  "status",
  "attemptId",
  "attemptCount",
  "stateVersion",
  "everUncertain",
  "sessionEpoch",
  "createdAt",
  "updatedAt",
  "lastErrorKind",
  "lastErrorCode",
]);
const ALLOWED_ERROR_CODES = new Set([
  "PGRST202",
  "PGRST205",
  "PGRST301",
  "PGRST303",
  "42P01",
  "42883",
  "42501",
  "40001",
  "55P03",
  "40P01",
  "23505",
  "23514",
  "22023",
  "P0002",
]);
const ALLOWED_ERROR_KINDS = new Set<FeeErrorKind>([
  "missing_migration",
  "auth_invalid",
  "permission_denied",
  "stale_preview",
  "conflict",
  "validation",
  "not_found",
  "malformed_response",
  "tenant_mismatch",
  "network",
  "unknown",
]);
const DEFINITIVE_MISSING_CODES = new Set([
  "42P01",
  "42883",
  "PGRST202",
  "PGRST205",
]);

export type FinancialIntentScope = {
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  intentKey: string;
};

export type FinancialIntentRecord = {
  schemaVersion: typeof INTENT_SCHEMA_VERSION;
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  intentKey: string;
  intentId: string;
  requestKey: string;
  payloadHash: string;
  status: IntentStatus;
  attemptId: string | null;
  attemptCount: number;
  stateVersion: number;
  everUncertain: boolean;
  sessionEpoch: number;
  createdAt: string;
  updatedAt: string;
  lastErrorKind?: FeeErrorKind;
  lastErrorCode?: string;
};

export type AttemptToken = Readonly<{
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  intentKey: string;
  intentId: string;
  requestKey: string;
  attemptId: string;
  payloadHash: string;
  sessionEpoch: number;
}>;

export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

export type IntentPersistenceHealth = {
  persistenceMode: "session" | "blocked";
  storageAvailable: boolean;
  corruptedBucketDetected: boolean;
  pendingRecoverySync: boolean;
  authState: AuthLifecycleState;
  crossTabCoordination: "web_locks" | "unavailable";
  writeReady: boolean;
  warning: string | null;
};

type FailureReason =
  | "invalid_scope"
  | "invalid_payload"
  | "no_active_session"
  | "session_suspended"
  | "stale_session"
  | "actor_mismatch"
  | "intent_changed"
  | "counter_overflow"
  | "storage_unavailable"
  | "corrupted_pending_state"
  | "missing_intent"
  | "already_in_flight"
  | "payload_conflict"
  | "stale_token"
  | "invalid_state"
  | "uncertain_preserved";

export type AcquireIntentResult<T = unknown> =
  | {
      ok: true;
      reused: boolean;
      intent: Readonly<FinancialIntentRecord>;
      snapshot: Readonly<T>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason: FailureReason;
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type BeginAttemptResult<T = unknown> =
  | {
      ok: true;
      token: AttemptToken;
      snapshot: Readonly<T>;
      intent: Readonly<FinancialIntentRecord>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason: FailureReason;
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type TransitionResult =
  | { ok: true; intent: Readonly<FinancialIntentRecord> | null }
  | {
      ok: false;
      reason: FailureReason;
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type IntentOutcomeDisposition =
  "committed" | "definitive_failure" | "conflict_needs_reconcile" | "uncertain";

// ---------------------------------------------------------------------------
// Internal authoritative tab coordinator (one per StorageLike instance)
// ---------------------------------------------------------------------------

type TabEntry = {
  record: FinancialIntentRecord;
  isLiveInFlight: boolean;
  dirty: boolean;
};

type Tombstone = {
  settlement: "committed" | "definitive_failure";
  record: FinancialIntentRecord;
};

type ReconciliationPlan = {
  bk: string;
  nextEntries: Map<string, TabEntry>;
  nextTombs: Map<string, Tombstone>;
  needsFlush: boolean;
  recoveredFromTombstones: Map<string, FinancialIntentRecord>;
};

type TabCoordinator = {
  entries: Map<string, Map<string, TabEntry>>;
  tombstones: Map<string, Map<string, Tombstone>>;
  corruptedBuckets: Set<string>;
  slotSeq: Map<string, number>;
  nextSlotSeq: number;
  storageUsable: boolean;
  lastStorageWarning: string | null;
};

const coordinators = new WeakMap<StorageLike, TabCoordinator>();
const activeCoordinators = new Set<TabCoordinator>();
let sharedManager: FinancialIntentManager | null = null;

function createCoordinator(): TabCoordinator {
  return {
    entries: new Map(),
    tombstones: new Map(),
    corruptedBuckets: new Set(),
    slotSeq: new Map(),
    nextSlotSeq: 0,
    storageUsable: true,
    lastStorageWarning: null,
  };
}

function getCoordinator(storage: StorageLike): TabCoordinator {
  let c = coordinators.get(storage);
  if (!c) {
    c = createCoordinator();
    coordinators.set(storage, c);
  }
  return c;
}

function trackCoordinator(c: TabCoordinator): void {
  const hasState =
    c.entries.size > 0 ||
    c.tombstones.size > 0 ||
    c.corruptedBuckets.size > 0 ||
    c.slotSeq.size > 0 ||
    !c.storageUsable;
  if (hasState) {
    activeCoordinators.add(c);
  } else {
    activeCoordinators.delete(c);
  }
}

function resetCoordinator(c: TabCoordinator): void {
  c.entries.clear();
  c.tombstones.clear();
  c.corruptedBuckets.clear();
  c.slotSeq.clear();
  c.nextSlotSeq = 0;
  c.storageUsable = true;
  c.lastStorageWarning = null;
  activeCoordinators.delete(c);
}

/** Test helper ONLY: reports how many non-empty coordinators are strongly tracked. */
export function __getActiveCoordinatorCountForTest(): number {
  return activeCoordinators.size;
}

/** Test helper ONLY: inspects exact dirty/tombstone slot keys without triggering sync. */
export function __getBucketDebugStateForTest(
  storage: StorageLike,
  actorId: string,
  instituteId: string,
): { dirtySlots: string[]; tombstoneSlots: string[] } {
  const c = coordinators.get(storage);
  if (!c) return { dirtySlots: [], tombstoneSlots: [] };
  const bk = bucketKeyFor(actorId.toLowerCase(), instituteId.toLowerCase());
  const dirtySlots: string[] = [];
  const entries = c.entries.get(bk);
  if (entries) {
    for (const [sk, e] of entries.entries()) {
      if (e.dirty) dirtySlots.push(sk);
    }
  }
  const tombs = c.tombstones.get(bk);
  const tombstoneSlots = tombs ? Array.from(tombs.keys()) : [];
  return { dirtySlots, tombstoneSlots };
}

function safeNext(value: number): number | null {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  if (value >= Number.MAX_SAFE_INTEGER) return null;
  return value + 1;
}

// ---------------------------------------------------------------------------
// Centralized session & workspace eligibility state
// ---------------------------------------------------------------------------

let globalSessionEpoch = 1;
let globalActiveActorId: string | null = null;
let globalAuthState: AuthLifecycleState = "inactive";

export function getFinancialSessionState(): {
  sessionEpoch: number;
  activeActorId: string | null;
  authState: AuthLifecycleState;
} {
  return {
    sessionEpoch: globalSessionEpoch,
    activeActorId: globalActiveActorId,
    authState: globalAuthState,
  };
}

/**
 * Activates financial eligibility ONLY after BOTH Auth verification AND
 * workspace membership authorization have succeeded.
 *
 * - Same actor recovering from "suspended": preserves sessionEpoch, in-memory
 *   unresolved metadata, and persisted keys (never silently replaces keys).
 * - Different actor: increments epoch, clears tab coordinators, and purges
 *   previous-account persisted metadata.
 */
export function activateFinancialSession(
  actorId: string,
  options: { workspaceVerified: true },
): number {
  if (!options?.workspaceVerified) {
    throw new Error(
      "Workspace authorization must be verified before activation.",
    );
  }
  const normalized = normalizeUuid(actorId);
  if (!normalized) {
    throw new TypeError("Authenticated actor ID must be a valid UUID.");
  }
  if (globalActiveActorId !== null && globalActiveActorId !== normalized) {
    // Confirmed account change: isolate previous account completely.
    const nextEpoch = safeNext(globalSessionEpoch);
    if (nextEpoch === null) {
      throw new RangeError("Session epoch overflow.");
    }
    globalSessionEpoch = nextEpoch;
    for (const c of activeCoordinators) resetCoordinator(c);
    purgePersistedSessionMetadata(defaultSessionStorage());
  }
  globalActiveActorId = normalized;
  globalAuthState = "active";
  return globalSessionEpoch;
}

/**
 * Temporarily suspends NEW financial submissions during re-verification,
 * HTTP 503, or network outages. Preserves recoverable metadata, epoch, and
 * active actor so in-flight callbacks of the SAME actor can still record
 * uncertainty safely.
 */
export function suspendFinancialSession(): number {
  if (globalAuthState === "active") {
    globalAuthState = "suspended";
  }
  return globalSessionEpoch;
}

/**
 * Destructive auth/session teardown ONLY (confirmed logout, 401/403 expiry,
 * revoked/missing workspace, password change/reset, global sign-out).
 * Does NOT settle, cancel, or recover any uncertain database transaction.
 */
export function invalidateFinancialSession(
  storage: StorageLike | null = defaultSessionStorage(),
): number {
  const nextEpoch = safeNext(globalSessionEpoch);
  globalSessionEpoch = nextEpoch ?? Number.MAX_SAFE_INTEGER;
  globalActiveActorId = null;
  globalAuthState = "inactive";
  for (const c of activeCoordinators) resetCoordinator(c);
  purgePersistedSessionMetadata(storage);
  return globalSessionEpoch;
}

/**
 * Test helper ONLY: clears volatile tab coordinator memory for a storage
 * instance to simulate a genuine tab reload while preserving storage contents.
 */
export function __resetTabCoordinatorForReloadTest(
  storage?: StorageLike | null,
): void {
  if (storage) {
    const c = coordinators.get(storage);
    if (c) resetCoordinator(c);
    return;
  }
  for (const c of activeCoordinators) resetCoordinator(c);
}

export function getSharedFinancialIntentManager(): FinancialIntentManager {
  if (!sharedManager) {
    sharedManager = new FinancialIntentManager();
  }
  return sharedManager;
}

// ---------------------------------------------------------------------------
// Key generators & strict validators
// ---------------------------------------------------------------------------

export function isValidRequestKey(key: unknown): key is string {
  return typeof key === "string" && SQL_REQUEST_KEY_RE.test(key);
}

export function isValidGeneratedKey(key: unknown): key is string {
  return typeof key === "string" && GENERATED_KEY_RE.test(key);
}

export function createRequestKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createOpaqueIntentKey(): string {
  return createRequestKey();
}

export function isValidOpaqueIntentKey(value: unknown): value is string {
  return isValidGeneratedKey(value);
}

function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string" || !UUID_RE.test(value)) return null;
  return value.toLowerCase();
}

function isValidOperation(value: unknown): value is FinancialOperation {
  return typeof value === "string" && OPERATION_SET.has(value);
}

export function isValidCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !CANONICAL_ISO_RE.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString() === value;
}

function hasOnlyKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function bucketKeyFor(actorId: string, instituteId: string): string {
  return `${INTENT_STORAGE_PREFIX}${actorId}:${instituteId}`;
}

function slotKeyFor(operation: FinancialOperation, intentKey: string): string {
  return `${operation}::${intentKey}`;
}

function slotIdFor(bk: string, sk: string): string {
  return `${bk}::${sk}`;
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
    return { ok: false, message: "Unsupported financial operation." };
  }
  if (!isValidOpaqueIntentKey(scope.intentKey)) {
    return {
      ok: false,
      message: "Intent key must be a genuinely opaque generated identifier.",
    };
  }
  return {
    ok: true,
    value: {
      actorId,
      instituteId,
      operation: scope.operation,
      intentKey: scope.intentKey.toLowerCase(),
    },
  };
}

function isValidAttemptToken(token: unknown): token is AttemptToken {
  if (!token || typeof token !== "object") return false;
  const t = token as Record<string, unknown>;
  return (
    normalizeUuid(t.actorId) !== null &&
    normalizeUuid(t.instituteId) !== null &&
    isValidOperation(t.operation) &&
    isValidOpaqueIntentKey(t.intentKey) &&
    isValidGeneratedKey(t.intentId) &&
    isValidGeneratedKey(t.requestKey) &&
    isValidGeneratedKey(t.attemptId) &&
    typeof t.payloadHash === "string" &&
    SHA256_HEX_RE.test(t.payloadHash) &&
    typeof t.sessionEpoch === "number" &&
    Number.isSafeInteger(t.sessionEpoch) &&
    t.sessionEpoch >= 1
  );
}

// ---------------------------------------------------------------------------
// Deep immutable snapshot, generic RPC boundary & SHA-256 fingerprinting
// ---------------------------------------------------------------------------

function cloneAndValidateValue(
  value: unknown,
  seen: Set<object>,
  keyName?: string,
): unknown {
  if (value === null) return null;
  const t = typeof value;
  if (t === "string" || t === "boolean") return value;
  if (t === "number") {
    const n = value as number;
    if (!Number.isFinite(n)) {
      throw new TypeError("Non-finite numbers are not allowed in payloads.");
    }
    if (Number.isInteger(n) && !Number.isSafeInteger(n)) {
      throw new TypeError("Unsafe integers are not allowed in payloads.");
    }
    if (keyName && keyName.endsWith("_paise")) {
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new TypeError(
          `Monetary field "${keyName}" must be a non-negative safe integer in paise.`,
        );
      }
    }
    return Object.is(n, -0) ? 0 : n;
  }
  if (t !== "object") {
    throw new TypeError(`Unsupported value type in payload: ${t}`);
  }
  const obj = value as object;
  if (seen.has(obj)) {
    throw new TypeError("Circular references are not allowed in payloads.");
  }
  seen.add(obj);
  try {
    if (Array.isArray(value)) {
      const cloned: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) {
          throw new TypeError("Sparse arrays are not allowed in payloads.");
        }
        const item = value[i];
        if (item === undefined) {
          throw new TypeError("Array elements must not be undefined.");
        }
        cloned.push(cloneAndValidateValue(item, seen));
      }
      return Object.freeze(cloned);
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(
        "Only plain objects, arrays and JSON primitives are allowed.",
      );
    }
    const rec = value as Record<string, unknown>;
    const cloned: Record<string, unknown> = {};
    const keys = Object.keys(rec).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const k of keys) {
      const v = rec[k];
      if (v === undefined) continue;
      if (k.endsWith("_paise") && v !== null && typeof v !== "number") {
        throw new TypeError(
          `Monetary field "${k}" must be a non-negative safe integer in paise.`,
        );
      }
      cloned[k] = cloneAndValidateValue(v, seen, k);
    }
    return Object.freeze(cloned);
  } finally {
    seen.delete(obj);
  }
}

export function freezeSubmissionPayload<T>(payload: T): Readonly<T> {
  if (payload === undefined) {
    throw new TypeError("Payload must not be undefined.");
  }
  return cloneAndValidateValue(payload, new Set()) as Readonly<T>;
}

export function canonicalizePayload(payload: unknown): string {
  return JSON.stringify(freezeSubmissionPayload(payload));
}

export async function fingerprintPayload(
  operation: FinancialOperation,
  payload: unknown,
): Promise<string> {
  if (!isValidOperation(operation)) {
    throw new TypeError("Unsupported financial operation.");
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto SHA-256 is unavailable.");
  }
  const canonical = `${operation}:${canonicalizePayload(payload)}`;
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Generic transport boundary only — rejects caller request keys & tenant mismatch. */
export function validateGenericRpcBoundary(
  expectedInstituteId: string,
  payload: unknown,
): { ok: true } | { ok: false; message: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, message: "Financial payload must be a plain object." };
  }
  const rec = payload as Record<string, unknown>;
  if ("p_request_key" in rec || "request_key" in rec) {
    return {
      ok: false,
      message: "Caller-supplied request keys are forbidden.",
    };
  }
  const expected = expectedInstituteId.toLowerCase();
  for (const key of ["p_institute_id", "institute_id", "tenant"] as const) {
    if (key in rec && rec[key] !== undefined) {
      const id = normalizeUuid(rec[key]);
      if (!id || id !== expected) {
        return {
          ok: false,
          message: `Payload field "${key}" must match the selected institute UUID.`,
        };
      }
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Conservative write-side error classification (separate from read auth!)
// ---------------------------------------------------------------------------

/**
 * Classifies a WRITE outcome conservatively.
 * Contradictory HTTP status + DB error codes (e.g. 401/403 paired with a DB
 * code like 23514/40001, or 404 paired with 42501) stay "uncertain" so a
 * proxy/gateway anomaly can never prematurely release a financial request key.
 */
export function classifyIntentError(
  err: FeeError,
  context?: { everUncertain?: boolean; attemptCount?: number },
): IntentOutcomeDisposition {
  if (context?.everUncertain || (context?.attemptCount ?? 0) > 1) {
    return "uncertain";
  }
  const s = err.httpStatus;
  if (typeof s === "number" && (s >= 500 || s === 408 || s === 429)) {
    return "uncertain";
  }
  // Contradictory HTTP status vs SQLSTATE code -> fail closed as uncertain.
  if (
    s === 401 &&
    err.code &&
    err.code !== "PGRST301" &&
    err.code !== "PGRST303"
  ) {
    return "uncertain";
  }
  if (s === 403 && err.code && err.code !== "42501") {
    return "uncertain";
  }
  // Any HTTP 404 lacking a recognized missing-resource SQLSTATE/PostgREST code
  // (e.g. plain proxy 404 or contradictory 40001/23514/PGRST301/42501) stays
  // uncertain so unresolved request keys are never prematurely released.
  if (
    s === 404 &&
    (!err.code ||
      (err.code !== "P0002" && !DEFINITIVE_MISSING_CODES.has(err.code)))
  ) {
    return "uncertain";
  }
  if (err.code === "22023") {
    return err.idempotencyConflict === false
      ? "definitive_failure"
      : "conflict_needs_reconcile";
  }
  if (err.kind === "missing_migration") {
    return err.code && DEFINITIVE_MISSING_CODES.has(err.code)
      ? "definitive_failure"
      : "uncertain";
  }
  if (err.kind === "not_found") {
    return err.code === "P0002" ? "definitive_failure" : "uncertain";
  }
  if (
    err.kind === "auth_invalid" ||
    err.kind === "permission_denied" ||
    err.kind === "stale_preview" ||
    err.kind === "validation"
  ) {
    return "definitive_failure";
  }
  return "uncertain";
}

// ---------------------------------------------------------------------------
// Best-effort cross-tab coordination (Web Locks API)
// ---------------------------------------------------------------------------

export function getCrossTabCoordinationMode(): "web_locks" | "unavailable" {
  return typeof globalThis.navigator !== "undefined" &&
    typeof globalThis.navigator.locks?.request === "function"
    ? "web_locks"
    : "unavailable";
}

export async function runWithCrossTabLock<T>(
  actorId: string,
  instituteId: string,
  operation: FinancialOperation,
  intentKey: string,
  fn: () => Promise<T>,
  options?: { requireCoordination?: boolean },
): Promise<
  | { ok: true; value: T }
  | {
      ok: false;
      reason: "concurrent_tab_active" | "cross_tab_coordination_unavailable";
      message: string;
    }
> {
  if (getCrossTabCoordinationMode() !== "web_locks") {
    if (options?.requireCoordination) {
      return {
        ok: false,
        reason: "cross_tab_coordination_unavailable",
        message: "Cross-tab coordination is unavailable in this browser.",
      };
    }
    return { ok: true, value: await fn() };
  }
  const lockName = `${INTENT_STORAGE_PREFIX}lock:${actorId.toLowerCase()}:${instituteId.toLowerCase()}:${operation}:${intentKey.toLowerCase()}`;
  let acquired = false;
  let result: T | undefined;
  await globalThis.navigator.locks.request(
    lockName,
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return;
      acquired = true;
      result = await fn();
    },
  );
  if (!acquired) {
    return {
      ok: false,
      reason: "concurrent_tab_active",
      message: "This financial action is already running in another tab.",
    };
  }
  return { ok: true, value: result as T };
}

// ---------------------------------------------------------------------------
// Storage adapter & strict reachable-state record reconstruction
// ---------------------------------------------------------------------------

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function purgePersistedSessionMetadata(storage: StorageLike | null): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(INTENT_STORAGE_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    // Never throw on auth teardown.
  }
}

function reconstructPersistedRecord(
  raw: unknown,
  expectedActorId: string,
  expectedInstituteId: string,
): FinancialIntentRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!hasOnlyKeys(r, ALLOWED_RECORD_KEYS)) return null;
  if (r.schemaVersion !== INTENT_SCHEMA_VERSION) return null;

  const actorId = normalizeUuid(r.actorId);
  const instituteId = normalizeUuid(r.instituteId);
  if (actorId !== expectedActorId || instituteId !== expectedInstituteId) {
    return null;
  }
  if (!isValidOperation(r.operation)) return null;
  if (!isValidOpaqueIntentKey(r.intentKey)) return null;
  if (!isValidGeneratedKey(r.intentId)) return null;
  if (!isValidGeneratedKey(r.requestKey)) return null;
  if (typeof r.payloadHash !== "string" || !SHA256_HEX_RE.test(r.payloadHash)) {
    return null;
  }
  if (
    r.status !== "pending" &&
    r.status !== "in_flight" &&
    r.status !== "uncertain"
  ) {
    return null;
  }
  if (r.attemptId !== null && !isValidGeneratedKey(r.attemptId)) return null;
  if (
    typeof r.attemptCount !== "number" ||
    !Number.isSafeInteger(r.attemptCount) ||
    r.attemptCount < 0
  ) {
    return null;
  }
  if (
    typeof r.stateVersion !== "number" ||
    !Number.isSafeInteger(r.stateVersion) ||
    r.stateVersion < 1
  ) {
    return null;
  }
  if (typeof r.everUncertain !== "boolean") return null;
  if (
    typeof r.sessionEpoch !== "number" ||
    !Number.isSafeInteger(r.sessionEpoch) ||
    r.sessionEpoch < 1
  ) {
    return null;
  }
  if (
    !isValidCanonicalTimestamp(r.createdAt) ||
    !isValidCanonicalTimestamp(r.updatedAt) ||
    Date.parse(r.createdAt) > Date.parse(r.updatedAt)
  ) {
    return null;
  }

  // Exact closed-form reachable-state invariants (A22-M02):
  if (
    r.status === "pending" &&
    (r.attemptCount !== 0 ||
      r.stateVersion !== 1 ||
      r.attemptId !== null ||
      r.everUncertain ||
      r.lastErrorKind !== undefined ||
      r.lastErrorCode !== undefined)
  ) {
    return null;
  }
  if (
    r.status === "in_flight" &&
    (r.attemptCount < 1 ||
      r.stateVersion !== r.attemptCount * 2 ||
      r.attemptId === null ||
      r.everUncertain !== r.attemptCount > 1)
  ) {
    return null;
  }
  if (
    r.status === "uncertain" &&
    (r.attemptCount < 1 ||
      r.stateVersion !== r.attemptCount * 2 + 1 ||
      r.attemptId === null ||
      !r.everUncertain)
  ) {
    return null;
  }

  let lastErrorKind: FeeErrorKind | undefined;
  if (r.lastErrorKind !== undefined) {
    if (
      typeof r.lastErrorKind !== "string" ||
      !ALLOWED_ERROR_KINDS.has(r.lastErrorKind as FeeErrorKind)
    ) {
      return null;
    }
    lastErrorKind = r.lastErrorKind as FeeErrorKind;
  }

  let lastErrorCode: string | undefined;
  if (r.lastErrorCode !== undefined) {
    if (
      typeof r.lastErrorCode !== "string" ||
      !ALLOWED_ERROR_CODES.has(r.lastErrorCode)
    ) {
      return null;
    }
    lastErrorCode = r.lastErrorCode;
  }

  return {
    schemaVersion: INTENT_SCHEMA_VERSION,
    actorId,
    instituteId,
    operation: r.operation,
    intentKey: r.intentKey.toLowerCase(),
    intentId: r.intentId.toLowerCase(),
    requestKey: r.requestKey.toLowerCase(),
    payloadHash: r.payloadHash,
    status: r.status,
    attemptId: r.attemptId === null ? null : r.attemptId.toLowerCase(),
    attemptCount: r.attemptCount,
    stateVersion: r.stateVersion,
    everUncertain: r.everUncertain,
    sessionEpoch: r.sessionEpoch,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(lastErrorKind !== undefined ? { lastErrorKind } : {}),
    ...(lastErrorCode !== undefined ? { lastErrorCode } : {}),
  };
}

function hasMatchingImmutableIdentity(
  a: FinancialIntentRecord,
  b: FinancialIntentRecord,
): boolean {
  return (
    a.schemaVersion === b.schemaVersion &&
    a.actorId === b.actorId &&
    a.instituteId === b.instituteId &&
    a.operation === b.operation &&
    a.intentKey === b.intentKey &&
    a.intentId === b.intentId &&
    a.requestKey === b.requestKey &&
    a.payloadHash === b.payloadHash &&
    a.createdAt === b.createdAt
  );
}

function recordsMatchCompletely(
  a: FinancialIntentRecord,
  b: FinancialIntentRecord,
): boolean {
  return (
    hasMatchingImmutableIdentity(a, b) &&
    a.status === b.status &&
    a.attemptId === b.attemptId &&
    a.attemptCount === b.attemptCount &&
    a.stateVersion === b.stateVersion &&
    a.everUncertain === b.everUncertain &&
    a.sessionEpoch === b.sessionEpoch &&
    a.updatedAt === b.updatedAt &&
    a.lastErrorKind === b.lastErrorKind &&
    a.lastErrorCode === b.lastErrorCode
  );
}

function cloneEntryMap(
  src: Map<string, TabEntry> | undefined,
): Map<string, TabEntry> {
  const out = new Map<string, TabEntry>();
  if (!src) return out;
  for (const [k, e] of src.entries()) {
    out.set(k, {
      record: { ...e.record },
      isLiveInFlight: e.isLiveInFlight,
      dirty: e.dirty,
    });
  }
  return out;
}

function cloneTombstoneMap(
  src: Map<string, Tombstone> | undefined,
): Map<string, Tombstone> {
  const out = new Map<string, Tombstone>();
  if (!src) return out;
  for (const [k, t] of src.entries()) {
    out.set(k, {
      settlement: t.settlement,
      record: { ...t.record },
    });
  }
  return out;
}

function validateMonotonicProgression(
  older: FinancialIntentRecord,
  newer: FinancialIntentRecord,
): boolean {
  if (!hasMatchingImmutableIdentity(older, newer)) return false;
  if (newer.stateVersion <= older.stateVersion) return false;
  if (newer.attemptCount < older.attemptCount) return false;
  if (older.everUncertain && !newer.everUncertain) return false;
  if (Date.parse(newer.updatedAt) < Date.parse(older.updatedAt)) return false;
  if (newer.attemptCount === older.attemptCount) {
    return (
      older.status === "in_flight" &&
      newer.status === "uncertain" &&
      older.attemptId === newer.attemptId
    );
  }
  if (newer.attemptCount > 1 && !newer.everUncertain) return false;
  return newer.attemptId !== older.attemptId;
}

function hasCollisionWithMaps(
  sk: string,
  stored: FinancialIntentRecord,
  entries: Map<string, TabEntry>,
  tombs: Map<string, Tombstone>,
): string | null {
  for (const [eSk, e] of entries.entries()) {
    if (
      eSk !== sk &&
      (e.record.intentId === stored.intentId ||
        e.record.requestKey === stored.requestKey)
    ) {
      return "Conflicting duplicate identifier across slots.";
    }
    if (
      eSk === sk &&
      e.record.intentId !== stored.intentId &&
      e.record.requestKey === stored.requestKey
    ) {
      return "Conflicting duplicate request key for different intent.";
    }
  }
  for (const [tSk, t] of tombs.entries()) {
    if (
      tSk !== sk &&
      (t.record.intentId === stored.intentId ||
        t.record.requestKey === stored.requestKey)
    ) {
      return "Conflicting duplicate identifier against settled record across slots.";
    }
    if (
      tSk === sk &&
      t.record.intentId !== stored.intentId &&
      t.record.requestKey === stored.requestKey
    ) {
      return "Conflicting duplicate request key against settled intent.";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// FinancialIntentManager (thin facade over shared TabCoordinator)
// ---------------------------------------------------------------------------

export class FinancialIntentManager {
  private readonly storage: StorageLike | null;
  private readonly coord: TabCoordinator | null;
  private readonly now: () => Date;

  constructor(options?: { storage?: StorageLike | null; now?: () => Date }) {
    this.storage =
      options && "storage" in options
        ? (options.storage ?? null)
        : defaultSessionStorage();
    this.coord = this.storage ? getCoordinator(this.storage) : null;
    this.now = options?.now ?? (() => new Date());
  }

  getHealth(actorId?: string, instituteId?: string): IntentPersistenceHealth {
    const crossTab = getCrossTabCoordinationMode();
    if (!this.storage || !this.coord) {
      return {
        persistenceMode: "blocked",
        storageAvailable: false,
        corruptedBucketDetected: false,
        pendingRecoverySync: false,
        authState: globalAuthState,
        crossTabCoordination: crossTab,
        writeReady: false,
        warning:
          "Session recovery storage is unavailable. Financial submissions are blocked.",
      };
    }

    let corrupted = this.coord.corruptedBuckets.size > 0;
    let pendingSync = false;
    let scopeValid = true;
    let scopedActor: string | null = null;
    const checkBuckets = (bk: string) => {
      const entries = this.coord!.entries.get(bk);
      if (entries) {
        for (const e of entries.values()) {
          if (e.dirty) {
            pendingSync = true;
            return;
          }
        }
      }
      const tombs = this.coord!.tombstones.get(bk);
      if (tombs && tombs.size > 0) pendingSync = true;
    };

    if (actorId !== undefined || instituteId !== undefined) {
      const a = normalizeUuid(actorId);
      const i = normalizeUuid(instituteId);
      if (!a || !i) {
        scopeValid = false;
      } else {
        scopedActor = a;
        const bk = bucketKeyFor(a, i);
        corrupted = this.coord.corruptedBuckets.has(bk);
        checkBuckets(bk);
      }
    } else {
      for (const bk of this.coord.entries.keys()) checkBuckets(bk);
      for (const bk of this.coord.tombstones.keys()) checkBuckets(bk);
    }

    const authReady =
      scopeValid &&
      globalAuthState === "active" &&
      globalActiveActorId !== null &&
      (scopedActor === null || globalActiveActorId === scopedActor);
    const writeReady =
      this.coord.storageUsable && !corrupted && !pendingSync && authReady;

    let warning = this.coord.lastStorageWarning;
    if (corrupted) {
      warning =
        "Corrupted pending-request metadata was detected. Financial submissions are blocked.";
    } else if (pendingSync) {
      warning =
        "Unresolved transaction state is awaiting recovery storage sync.";
    } else if (globalAuthState === "suspended") {
      warning =
        "Authentication is temporarily suspended. New submissions are paused while recoverable metadata is preserved.";
    } else if (scopedActor !== null && globalActiveActorId !== scopedActor) {
      warning = "Authenticated account does not match the requested scope.";
    }

    return {
      persistenceMode:
        scopeValid && this.coord.storageUsable && !corrupted && !pendingSync
          ? "session"
          : "blocked",
      storageAvailable: this.coord.storageUsable,
      corruptedBucketDetected: corrupted,
      pendingRecoverySync: pendingSync,
      authState: globalAuthState,
      crossTabCoordination: crossTab,
      writeReady,
      warning,
    };
  }

  private checkEligibility(
    actorId: string,
    mode: "submit" | "settle" | "read",
    capturedEpoch?: number,
  ): { ok: true } | { ok: false; reason: FailureReason; message: string } {
    if (capturedEpoch !== undefined && capturedEpoch !== globalSessionEpoch) {
      return {
        ok: false,
        reason: "stale_session",
        message: "Session changed or ended; action ignored.",
      };
    }
    if (globalAuthState === "inactive" || globalActiveActorId === null) {
      return {
        ok: false,
        reason: "no_active_session",
        message: "An active authenticated session is required.",
      };
    }
    if (globalActiveActorId !== actorId) {
      return {
        ok: false,
        reason: "actor_mismatch",
        message: "Authenticated account does not match the intent actor.",
      };
    }
    if (mode === "submit" && globalAuthState === "suspended") {
      return {
        ok: false,
        reason: "session_suspended",
        message:
          "Access verification is temporarily unavailable. New submissions are paused; unresolved records are preserved.",
      };
    }
    return { ok: true };
  }

  private bumpSlotSeq(bk: string, sk: string): void {
    if (!this.coord) return;
    const next = safeNext(this.coord.nextSlotSeq);
    if (next !== null) {
      this.coord.nextSlotSeq = next;
      this.coord.slotSeq.set(slotIdFor(bk, sk), next);
    }
  }

  private getSlotSeq(bk: string, sk: string): number {
    return this.coord?.slotSeq.get(slotIdFor(bk, sk)) ?? 0;
  }

  private bucketMap(bk: string): Map<string, TabEntry> {
    let m = this.coord!.entries.get(bk);
    if (!m) {
      m = new Map();
      this.coord!.entries.set(bk, m);
    }
    return m;
  }

  private tombstoneMap(bk: string): Map<string, Tombstone> {
    let m = this.coord!.tombstones.get(bk);
    if (!m) {
      m = new Map();
      this.coord!.tombstones.set(bk, m);
    }
    return m;
  }

  private markCorrupted(
    bk: string,
    message: string,
  ): {
    ok: false;
    reason: "corrupted_pending_state";
    message: string;
  } {
    this.coord!.corruptedBuckets.add(bk);
    this.coord!.lastStorageWarning = message;
    trackCoordinator(this.coord!);
    return { ok: false, reason: "corrupted_pending_state", message };
  }

  private recoverInFlightAsUncertain(
    stored: FinancialIntentRecord,
  ): FinancialIntentRecord | null {
    const nextVer = safeNext(stored.stateVersion);
    if (nextVer === null) return null;
    return {
      ...stored,
      status: "uncertain",
      everUncertain: true,
      stateVersion: nextVer,
    };
  }

  /**
   * Pure validation and reconciliation planner (A24-M01).
   * NEVER mutates coord.entries, coord.tombstones, or storage while validating
   * candidate records. Returns a complete cloned plan only after every record
   * in the bucket satisfies immutable-identity, tombstone, collision, and
   * same-slot supersession invariants.
   */
  private planBucketReconciliation(
    actorId: string,
    instituteId: string,
  ):
    | { ok: true; plan: ReconciliationPlan }
    | { ok: false; reason: FailureReason; message: string } {
    if (!this.storage || !this.coord) {
      return {
        ok: false,
        reason: "storage_unavailable",
        message: "Session recovery storage is unavailable.",
      };
    }
    const bk = bucketKeyFor(actorId, instituteId);
    if (this.coord.corruptedBuckets.has(bk)) {
      return {
        ok: false,
        reason: "corrupted_pending_state",
        message:
          "Corrupted pending-request metadata was detected. New submissions are blocked.",
      };
    }

    let rawText: string | null;
    try {
      rawText = this.storage.getItem(bk);
    } catch {
      this.coord.storageUsable = false;
      this.coord.lastStorageWarning =
        "Session recovery storage could not be read.";
      trackCoordinator(this.coord);
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.coord.lastStorageWarning,
      };
    }

    const parsedMap = new Map<string, FinancialIntentRecord>();
    if (rawText !== null) {
      if (rawText.trim() === "") {
        return this.markCorrupted(bk, "Corrupted empty pending-request entry.");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return this.markCorrupted(bk, "Corrupted pending-request metadata.");
      }
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !hasOnlyKeys(
          parsed as Record<string, unknown>,
          ALLOWED_ENVELOPE_KEYS,
        ) ||
        (parsed as { schemaVersion?: unknown }).schemaVersion !==
          INTENT_SCHEMA_VERSION ||
        normalizeUuid((parsed as { actorId?: unknown }).actorId) !== actorId ||
        normalizeUuid((parsed as { instituteId?: unknown }).instituteId) !==
          instituteId ||
        !Array.isArray((parsed as { intents?: unknown }).intents)
      ) {
        return this.markCorrupted(bk, "Corrupted pending-request envelope.");
      }

      const seenIntentIds = new Set<string>();
      const seenRequestKeys = new Set<string>();
      for (const item of (parsed as { intents: unknown[] }).intents) {
        const clean = reconstructPersistedRecord(item, actorId, instituteId);
        if (!clean) {
          return this.markCorrupted(bk, "Corrupted pending-request entry.");
        }
        const sk = slotKeyFor(clean.operation, clean.intentKey);
        if (
          parsedMap.has(sk) ||
          seenIntentIds.has(clean.intentId) ||
          seenRequestKeys.has(clean.requestKey)
        ) {
          return this.markCorrupted(
            bk,
            "Conflicting duplicate pending-request entries detected.",
          );
        }
        seenIntentIds.add(clean.intentId);
        seenRequestKeys.add(clean.requestKey);
        parsedMap.set(sk, clean);
      }
    }

    // Build isolated candidate maps (zero aliasing with authoritative state).
    const nextEntries = cloneEntryMap(this.coord.entries.get(bk));
    const nextTombs = cloneTombstoneMap(this.coord.tombstones.get(bk));
    let needsFlush = false;
    const recoveredFromTombstones = new Map<string, FinancialIntentRecord>();

    for (const [sk, stored] of parsedMap.entries()) {
      const collisionMsg = hasCollisionWithMaps(
        sk,
        stored,
        nextEntries,
        nextTombs,
      );
      if (collisionMsg) {
        return this.markCorrupted(bk, collisionMsg);
      }

      const tomb = nextTombs.get(sk);
      if (tomb) {
        // A24-M02: Ambiguous different-intent record on a tombstoned slot fails closed.
        if (stored.intentId !== tomb.record.intentId) {
          return this.markCorrupted(
            bk,
            "Conflicting unresolved intent occupies a settled slot.",
          );
        }
        // A24-H01: Immutable identity MUST match trusted settlement evidence.
        if (!hasMatchingImmutableIdentity(tomb.record, stored)) {
          return this.markCorrupted(
            bk,
            "Contradictory immutable identity against settled record.",
          );
        }
        if (stored.stateVersion === tomb.record.stateVersion) {
          if (!recordsMatchCompletely(tomb.record, stored)) {
            return this.markCorrupted(
              bk,
              "Contradictory settled record state at equal version.",
            );
          }
          needsFlush = true;
          continue;
        }
        if (stored.stateVersion < tomb.record.stateVersion) {
          if (!validateMonotonicProgression(stored, tomb.record)) {
            return this.markCorrupted(
              bk,
              "Contradictory older snapshot against settled record.",
            );
          }
          needsFlush = true;
          continue;
        }
        // stored.stateVersion > tomb.record.stateVersion:
        // Reject contradictory progressions; recover genuinely newer same-identity
        // records conservatively as uncertain preserving original requestKey.
        if (!validateMonotonicProgression(tomb.record, stored)) {
          return this.markCorrupted(
            bk,
            "Contradictory newer record against settled identity.",
          );
        }
        const safeRec =
          stored.status === "in_flight"
            ? this.recoverInFlightAsUncertain(stored)
            : {
                ...stored,
                status: "uncertain" as const,
                everUncertain: true,
              };
        if (!safeRec) {
          return {
            ok: false,
            reason: "counter_overflow",
            message: "State version limit reached; action blocked.",
          };
        }
        nextTombs.delete(sk);
        nextEntries.set(sk, {
          record: safeRec,
          isLiveInFlight: false,
          dirty: stored.status === "in_flight",
        });
        recoveredFromTombstones.set(sk, { ...safeRec });
        if (stored.status === "in_flight") needsFlush = true;
        continue;
      }

      const existing = nextEntries.get(sk);
      if (!existing) {
        if (stored.status === "in_flight") {
          const recovered = this.recoverInFlightAsUncertain(stored);
          if (!recovered) {
            return {
              ok: false,
              reason: "counter_overflow",
              message: "State version limit reached; action blocked.",
            };
          }
          nextEntries.set(sk, {
            record: recovered,
            isLiveInFlight: false,
            dirty: true,
          });
          needsFlush = true;
        } else {
          nextEntries.set(sk, {
            record: { ...stored },
            isLiveInFlight: false,
            dirty: false,
          });
        }
        continue;
      }

      // A24-M02: Different intentId on same slot without trusted supersession
      // evidence is ambiguous and MUST fail closed (never assume older!).
      if (existing.record.intentId !== stored.intentId) {
        return this.markCorrupted(
          bk,
          "Ambiguous conflicting financial intent occupies the same slot.",
        );
      }

      // Same intentId: enforce immutable identity + monotonic progression.
      if (!hasMatchingImmutableIdentity(existing.record, stored)) {
        return this.markCorrupted(
          bk,
          "Contradictory immutable identity for existing intent.",
        );
      }
      if (stored.stateVersion < existing.record.stateVersion) {
        if (!validateMonotonicProgression(stored, existing.record)) {
          return this.markCorrupted(
            bk,
            "Contradictory older snapshot for existing intent.",
          );
        }
        needsFlush = true;
        continue;
      }
      if (stored.stateVersion === existing.record.stateVersion) {
        if (!recordsMatchCompletely(existing.record, stored)) {
          return this.markCorrupted(
            bk,
            "Contradictory pending-request state at equal version.",
          );
        }
        if (existing.dirty) existing.dirty = false;
        continue;
      }
      // stored.stateVersion > existing.record.stateVersion
      if (!validateMonotonicProgression(existing.record, stored)) {
        return this.markCorrupted(
          bk,
          "Contradictory version progression in stored state.",
        );
      }

      // Recovered newer in_flight without matching live owner -> uncertain.
      const hasLiveOwner =
        stored.status === "in_flight" &&
        existing.isLiveInFlight &&
        existing.record.attemptId === stored.attemptId;
      if (stored.status === "in_flight" && !hasLiveOwner) {
        const recovered = this.recoverInFlightAsUncertain(stored);
        if (!recovered) {
          return {
            ok: false,
            reason: "counter_overflow",
            message: "State version limit reached; action blocked.",
          };
        }
        nextEntries.set(sk, {
          record: recovered,
          isLiveInFlight: false,
          dirty: true,
        });
        needsFlush = true;
      } else {
        nextEntries.set(sk, {
          record: { ...stored },
          isLiveInFlight: hasLiveOwner,
          dirty: false,
        });
      }
    }

    for (const [sk, entry] of nextEntries.entries()) {
      if (entry.dirty || !parsedMap.has(sk)) {
        needsFlush = true;
      }
    }
    if (nextTombs.size > 0) {
      needsFlush = true;
    }

    return {
      ok: true,
      plan: {
        bk,
        nextEntries,
        nextTombs,
        needsFlush,
        recoveredFromTombstones,
      },
    };
  }

  private applyReconciliationPlan(plan: ReconciliationPlan): void {
    if (!this.coord) return;
    if (plan.nextEntries.size === 0) {
      this.coord.entries.delete(plan.bk);
    } else {
      this.coord.entries.set(plan.bk, plan.nextEntries);
    }
    if (plan.nextTombs.size === 0) {
      this.coord.tombstones.delete(plan.bk);
    } else {
      this.coord.tombstones.set(plan.bk, plan.nextTombs);
    }
    trackCoordinator(this.coord);
  }

  private syncBucket(
    actorId: string,
    instituteId: string,
  ):
    | { ok: true; entries: Map<string, TabEntry> }
    | { ok: false; reason: FailureReason; message: string } {
    const planned = this.planBucketReconciliation(actorId, instituteId);
    if (!planned.ok) return planned;
    this.applyReconciliationPlan(planned.plan);
    if (planned.plan.needsFlush) {
      const flushed = this.flushBucket(actorId, instituteId, {
        skipReconcile: true,
      });
      if (!flushed.ok) return flushed;
    } else if (this.coord) {
      this.coord.storageUsable = true;
      trackCoordinator(this.coord);
    }
    return {
      ok: true,
      entries: this.coord?.entries.get(planned.plan.bk) ?? new Map(),
    };
  }

  private flushBucket(
    actorId: string,
    instituteId: string,
    options?: {
      skipReconcile?: boolean;
      target?: { slotKey: string; intentId: string };
    },
  ):
    | { ok: true }
    | {
        ok: false;
        reason: FailureReason;
        message: string;
        existing?: Readonly<FinancialIntentRecord>;
      } {
    if (!this.storage || !this.coord) {
      return {
        ok: false,
        reason: "storage_unavailable",
        message: "Session recovery storage is unavailable.",
      };
    }
    let targetRecovered: FinancialIntentRecord | undefined;
    // ALWAYS read, validate, and atomically apply reconciliation first (unless
    // caller just applied a validated plan) so settlement flushes never
    // overwrite corrupted storage or drop unknown rows.
    if (!options?.skipReconcile) {
      const planned = this.planBucketReconciliation(actorId, instituteId);
      if (!planned.ok) return planned;
      this.applyReconciliationPlan(planned.plan);
      if (options?.target) {
        const rec = planned.plan.recoveredFromTombstones.get(
          options.target.slotKey,
        );
        if (rec && rec.intentId === options.target.intentId) {
          targetRecovered = rec;
        }
      }
    }

    const bk = bucketKeyFor(actorId, instituteId);
    const mem = this.coord.entries.get(bk) ?? new Map<string, TabEntry>();
    const flushedVersions = new Map<
      string,
      { intentId: string; ver: number }
    >();
    const intents: FinancialIntentRecord[] = [];
    for (const [sk, entry] of mem.entries()) {
      intents.push(entry.record);
      flushedVersions.set(sk, {
        intentId: entry.record.intentId,
        ver: entry.record.stateVersion,
      });
    }
    const flushedTombs = cloneTombstoneMap(this.coord.tombstones.get(bk));

    try {
      if (intents.length === 0) {
        this.storage.removeItem(bk);
      } else {
        this.storage.setItem(
          bk,
          JSON.stringify({
            schemaVersion: INTENT_SCHEMA_VERSION,
            actorId,
            instituteId,
            intents,
          }),
        );
      }
      for (const [sk, snap] of flushedVersions.entries()) {
        const cur = mem.get(sk);
        if (
          cur &&
          cur.record.intentId === snap.intentId &&
          cur.record.stateVersion === snap.ver
        ) {
          cur.dirty = false;
        }
      }
      const liveTombs = this.coord.tombstones.get(bk);
      if (liveTombs) {
        for (const [sk, snap] of flushedTombs.entries()) {
          const cur = liveTombs.get(sk);
          if (
            cur &&
            cur.record.intentId === snap.record.intentId &&
            cur.record.stateVersion === snap.record.stateVersion
          ) {
            liveTombs.delete(sk);
          }
        }
        if (liveTombs.size === 0) this.coord.tombstones.delete(bk);
      }
      if (mem.size === 0) this.coord.entries.delete(bk);
      this.coord.storageUsable = true;
      this.coord.lastStorageWarning = null;
      trackCoordinator(this.coord);
      if (targetRecovered) {
        return {
          ok: false,
          reason: "uncertain_preserved",
          message:
            "A genuinely newer uncertain record for the same intent was preserved. Verify backend records.",
          existing: freezeCopy(targetRecovered),
        };
      }
      return { ok: true };
    } catch {
      this.coord.storageUsable = false;
      this.coord.lastStorageWarning =
        "Session recovery storage write failed. Unresolved intents remain protected in memory.";
      trackCoordinator(this.coord);
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.coord.lastStorageWarning,
        ...(targetRecovered ? { existing: freezeCopy(targetRecovered) } : {}),
      };
    }
  }

  async acquire<T>(
    scope: FinancialIntentScope,
    rawPayload: T,
  ): Promise<AcquireIntentResult<T>> {
    const capturedEpoch = globalSessionEpoch;
    const normalized = normalizeScope(scope);
    if (!normalized.ok) {
      return {
        ok: false,
        reason: "invalid_scope",
        message: normalized.message,
      };
    }
    const s = normalized.value;
    const preAuth = this.checkEligibility(s.actorId, "submit", capturedEpoch);
    if (!preAuth.ok) return preAuth;

    let snapshot: Readonly<T>;
    try {
      snapshot = freezeSubmissionPayload(rawPayload);
    } catch (err) {
      return {
        ok: false,
        reason: "invalid_payload",
        message:
          err instanceof Error ? err.message : "Invalid financial payload.",
      };
    }
    const boundary = validateGenericRpcBoundary(s.instituteId, snapshot);
    if (!boundary.ok) {
      return {
        ok: false,
        reason: "invalid_payload",
        message: boundary.message,
      };
    }

    const preSync = this.syncBucket(s.actorId, s.instituteId);
    if (!preSync.ok) return preSync;
    const bk = bucketKeyFor(s.actorId, s.instituteId);
    const sk = slotKeyFor(s.operation, s.intentKey);
    const preEntry = preSync.entries.get(sk);
    const expectedSeq = this.getSlotSeq(bk, sk);
    const expectedIntentId = preEntry?.record.intentId ?? null;
    const expectedVer = preEntry?.record.stateVersion ?? 0;

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    const postAuth = this.checkEligibility(s.actorId, "submit", capturedEpoch);
    if (!postAuth.ok) return postAuth;
    if (this.getSlotSeq(bk, sk) !== expectedSeq) {
      return {
        ok: false,
        reason: "intent_changed",
        message: "Financial intent changed while preparing request.",
      };
    }

    const sync = this.syncBucket(s.actorId, s.instituteId);
    if (!sync.ok) return sync;
    const existing = sync.entries.get(sk);
    if (
      (existing?.record.intentId ?? null) !== expectedIntentId ||
      (existing?.record.stateVersion ?? 0) !== expectedVer
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message: "Financial intent changed while preparing request.",
        ...(existing ? { existing: freezeCopy(existing.record) } : {}),
      };
    }

    if (existing) {
      if (existing.record.payloadHash !== payloadHash) {
        return {
          ok: false,
          reason: "payload_conflict",
          message:
            "A previous request for this action is unresolved. Retry it or verify backend records first.",
          existing: freezeCopy(existing.record),
        };
      }
      return {
        ok: true,
        reused: true,
        intent: freezeCopy(existing.record),
        snapshot,
        health: this.getHealth(s.actorId, s.instituteId),
      };
    }

    const ts = this.now().toISOString();
    const record: FinancialIntentRecord = {
      schemaVersion: INTENT_SCHEMA_VERSION,
      actorId: s.actorId,
      instituteId: s.instituteId,
      operation: s.operation,
      intentKey: s.intentKey,
      intentId: createRequestKey(),
      requestKey: createRequestKey(),
      payloadHash,
      status: "pending",
      attemptId: null,
      attemptCount: 0,
      stateVersion: 1,
      everUncertain: false,
      sessionEpoch: capturedEpoch,
      createdAt: ts,
      updatedAt: ts,
    };
    const prevTomb = this.coord!.tombstones.get(bk)?.get(sk);
    if (prevTomb) this.coord!.tombstones.get(bk)!.delete(sk);
    this.bucketMap(bk).set(sk, { record, isLiveInFlight: false, dirty: true });
    trackCoordinator(this.coord!);
    const flushed = this.flushBucket(s.actorId, s.instituteId, {
      target: { slotKey: sk, intentId: record.intentId },
    });
    if (!flushed.ok) {
      // A241-M01: Resolve CURRENT authoritative map (flushBucket may have
      // replaced coord.entries.get(bk) during applyReconciliationPlan).
      const curMap = this.coord!.entries.get(bk);
      const curEntry = curMap?.get(sk);
      if (
        curMap &&
        curEntry &&
        curEntry.record.intentId === record.intentId &&
        curEntry.record.stateVersion === record.stateVersion
      ) {
        curMap.delete(sk);
        if (curMap.size === 0) this.coord!.entries.delete(bk);
      }
      if (prevTomb && !this.coord!.tombstones.get(bk)?.has(sk)) {
        this.tombstoneMap(bk).set(sk, prevTomb);
      }
      trackCoordinator(this.coord!);
      return flushed;
    }
    this.bumpSlotSeq(bk, sk);

    return {
      ok: true,
      reused: false,
      intent: freezeCopy(record),
      snapshot,
      health: this.getHealth(s.actorId, s.instituteId),
    };
  }

  async beginAttempt<T>(
    scope: FinancialIntentScope,
    rawPayload: T,
  ): Promise<BeginAttemptResult<T>> {
    const capturedEpoch = globalSessionEpoch;
    const normalized = normalizeScope(scope);
    if (!normalized.ok) {
      return {
        ok: false,
        reason: "invalid_scope",
        message: normalized.message,
      };
    }
    const s = normalized.value;
    const preAuth = this.checkEligibility(s.actorId, "submit", capturedEpoch);
    if (!preAuth.ok) return preAuth;

    let snapshot: Readonly<T>;
    try {
      snapshot = freezeSubmissionPayload(rawPayload);
    } catch (err) {
      return {
        ok: false,
        reason: "invalid_payload",
        message:
          err instanceof Error ? err.message : "Invalid financial payload.",
      };
    }
    const boundary = validateGenericRpcBoundary(s.instituteId, snapshot);
    if (!boundary.ok) {
      return {
        ok: false,
        reason: "invalid_payload",
        message: boundary.message,
      };
    }

    const preSync = this.syncBucket(s.actorId, s.instituteId);
    if (!preSync.ok) return preSync;
    const bk = bucketKeyFor(s.actorId, s.instituteId);
    const sk = slotKeyFor(s.operation, s.intentKey);
    const preEntry = preSync.entries.get(sk);
    if (!preEntry) {
      return {
        ok: false,
        reason: "missing_intent",
        message: "No prepared request key exists for this action.",
      };
    }
    if (preEntry.record.status === "in_flight") {
      return {
        ok: false,
        reason: "already_in_flight",
        message: "This request is already being submitted.",
        existing: freezeCopy(preEntry.record),
      };
    }

    const expectedSeq = this.getSlotSeq(bk, sk);
    const expectedIntentId = preEntry.record.intentId;
    const expectedAttemptId = preEntry.record.attemptId;
    const expectedVer = preEntry.record.stateVersion;

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    const postAuth = this.checkEligibility(s.actorId, "submit", capturedEpoch);
    if (!postAuth.ok) return postAuth;
    if (this.getSlotSeq(bk, sk) !== expectedSeq) {
      return {
        ok: false,
        reason: "intent_changed",
        message: "Financial intent changed while preparing submission.",
      };
    }

    const sync = this.syncBucket(s.actorId, s.instituteId);
    if (!sync.ok) return sync;
    const existing = sync.entries.get(sk);
    if (
      !existing ||
      existing.record.intentId !== expectedIntentId ||
      existing.record.attemptId !== expectedAttemptId ||
      existing.record.stateVersion !== expectedVer
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message: "Financial intent changed while preparing submission.",
        ...(existing ? { existing: freezeCopy(existing.record) } : {}),
      };
    }
    if (existing.record.payloadHash !== payloadHash) {
      return {
        ok: false,
        reason: "payload_conflict",
        message: "Request details changed from the frozen intent.",
        existing: freezeCopy(existing.record),
      };
    }
    if (existing.record.status === "in_flight") {
      return {
        ok: false,
        reason: "already_in_flight",
        message: "This request is already being submitted.",
        existing: freezeCopy(existing.record),
      };
    }

    const nextCount = safeNext(existing.record.attemptCount);
    const nextVer = safeNext(existing.record.stateVersion);
    if (
      nextCount === null ||
      nextVer === null ||
      !Number.isSafeInteger(nextCount * 2)
    ) {
      return {
        ok: false,
        reason: "counter_overflow",
        message: "Attempt counter limit reached; verify backend records.",
      };
    }

    const prevEntry: TabEntry = { ...existing, record: { ...existing.record } };
    const attemptId = createRequestKey();
    const updated: FinancialIntentRecord = {
      ...existing.record,
      status: "in_flight",
      attemptId,
      attemptCount: nextCount,
      stateVersion: nextCount * 2,
      sessionEpoch: capturedEpoch,
      updatedAt: this.now().toISOString(),
    };
    // Always check slot in live coordinator map before restoring prevEntry on error.
    this.bucketMap(bk).set(sk, {
      record: updated,
      isLiveInFlight: true,
      dirty: true,
    });
    trackCoordinator(this.coord!);
    const flushed = this.flushBucket(s.actorId, s.instituteId, {
      target: { slotKey: sk, intentId: updated.intentId },
    });
    if (!flushed.ok) {
      const curMap = this.coord!.entries.get(bk);
      const curEntry = curMap?.get(sk);
      if (
        !curEntry ||
        (curEntry.record.intentId === updated.intentId &&
          curEntry.record.stateVersion === updated.stateVersion)
      ) {
        this.bucketMap(bk).set(sk, prevEntry);
      }
      trackCoordinator(this.coord!);
      return flushed;
    }
    this.bumpSlotSeq(bk, sk);

    const token: AttemptToken = Object.freeze({
      actorId: updated.actorId,
      instituteId: updated.instituteId,
      operation: updated.operation,
      intentKey: updated.intentKey,
      intentId: updated.intentId,
      requestKey: updated.requestKey,
      attemptId,
      payloadHash: updated.payloadHash,
      sessionEpoch: capturedEpoch,
    });

    return {
      ok: true,
      token,
      snapshot,
      intent: freezeCopy(updated),
      health: this.getHealth(s.actorId, s.instituteId),
    };
  }

  /**
   * Validates token strictly against IN-MEMORY coordinator first so settlement
   * of a recognized live attempt succeeds independently of storage read outages.
   */
  private resolveLiveToken(token: AttemptToken):
    | { ok: true; bk: string; sk: string; entry: TabEntry }
    | {
        ok: false;
        reason: FailureReason;
        message: string;
        existing?: Readonly<FinancialIntentRecord>;
      } {
    if (!isValidAttemptToken(token)) {
      return {
        ok: false,
        reason: "stale_token",
        message: "Invalid or incomplete attempt token.",
      };
    }
    const auth = this.checkEligibility(
      token.actorId,
      "settle",
      token.sessionEpoch,
    );
    if (!auth.ok) return auth;
    if (!this.coord) {
      return {
        ok: false,
        reason: "storage_unavailable",
        message: "Session recovery storage is unavailable.",
      };
    }

    const bk = bucketKeyFor(
      token.actorId.toLowerCase(),
      token.instituteId.toLowerCase(),
    );
    const sk = slotKeyFor(token.operation, token.intentKey.toLowerCase());
    const entry = this.coord.entries.get(bk)?.get(sk);
    if (
      !entry ||
      entry.record.intentId !== token.intentId.toLowerCase() ||
      entry.record.requestKey !== token.requestKey.toLowerCase() ||
      entry.record.payloadHash !== token.payloadHash ||
      entry.record.attemptId !== token.attemptId.toLowerCase()
    ) {
      return {
        ok: false,
        reason: "stale_token",
        message: "Callback does not match the current pending attempt.",
        ...(entry ? { existing: freezeCopy(entry.record) } : {}),
      };
    }
    if (entry.record.status !== "in_flight" || !entry.isLiveInFlight) {
      return {
        ok: false,
        reason: "invalid_state",
        message: "Only an active in-flight attempt may settle.",
        existing: freezeCopy(entry.record),
      };
    }
    return { ok: true, bk, sk, entry };
  }

  private transitionToUncertain(
    bk: string,
    sk: string,
    entry: TabEntry,
    error?: Pick<FeeError, "kind" | "code">,
  ): TransitionResult {
    const nextVer = entry.record.attemptCount * 2 + 1;
    if (!Number.isSafeInteger(nextVer)) {
      return {
        ok: false,
        reason: "counter_overflow",
        message: "State version limit reached.",
      };
    }
    const safeKind =
      error?.kind && ALLOWED_ERROR_KINDS.has(error.kind)
        ? error.kind
        : undefined;
    const safeCode =
      error?.code && ALLOWED_ERROR_CODES.has(error.code)
        ? error.code
        : undefined;

    const updated: FinancialIntentRecord = {
      ...entry.record,
      status: "uncertain",
      everUncertain: true,
      stateVersion: nextVer,
      updatedAt: this.now().toISOString(),
      ...(safeKind !== undefined ? { lastErrorKind: safeKind } : {}),
      ...(safeCode !== undefined ? { lastErrorCode: safeCode } : {}),
    };

    // ALWAYS record uncertainty in authoritative tab memory FIRST (independent
    // of storage read/write availability!).
    entry.record = updated;
    entry.isLiveInFlight = false;
    entry.dirty = true;
    this.bumpSlotSeq(bk, sk);

    const flushed = this.flushBucket(updated.actorId, updated.instituteId, {
      target: { slotKey: sk, intentId: updated.intentId },
    });
    if (!flushed.ok) {
      return {
        ok: false,
        reason: flushed.reason,
        message: flushed.message,
        existing: freezeCopy(updated),
      };
    }
    return { ok: true, intent: freezeCopy(updated) };
  }

  markUncertain(
    token: AttemptToken,
    error?: Pick<FeeError, "kind" | "code">,
  ): TransitionResult {
    const live = this.resolveLiveToken(token);
    if (!live.ok) return live;
    return this.transitionToUncertain(live.bk, live.sk, live.entry, error);
  }

  markCommitted(token: AttemptToken): TransitionResult {
    const live = this.resolveLiveToken(token);
    if (!live.ok) return live;

    // Preserve full trusted immutable settlement identity in memory FIRST so a
    // failed delete flush never drops identity checks or resurrects stale rows.
    const liveMap = this.bucketMap(live.bk);
    const settledRecord: FinancialIntentRecord = { ...live.entry.record };
    liveMap.delete(live.sk);
    if (liveMap.size === 0) this.coord!.entries.delete(live.bk);
    this.tombstoneMap(live.bk).set(live.sk, {
      settlement: "committed",
      record: settledRecord,
    });
    this.bumpSlotSeq(live.bk, live.sk);
    trackCoordinator(this.coord!);

    const flushed = this.flushBucket(
      token.actorId.toLowerCase(),
      token.instituteId.toLowerCase(),
      { target: { slotKey: live.sk, intentId: settledRecord.intentId } },
    );
    if (!flushed.ok) return flushed;
    return { ok: true, intent: null };
  }

  markDefinitiveFailure(token: AttemptToken, err: FeeError): TransitionResult {
    const live = this.resolveLiveToken(token);
    if (!live.ok) return live;

    const disposition = classifyIntentError(err, {
      everUncertain: live.entry.record.everUncertain,
      attemptCount: live.entry.record.attemptCount,
    });
    if (disposition !== "definitive_failure") {
      const preserved = this.transitionToUncertain(
        live.bk,
        live.sk,
        live.entry,
        err,
      );
      if (!preserved.ok) return preserved;
      return {
        ok: false,
        reason: "uncertain_preserved",
        message:
          "Earlier commit outcome is not disproven. Preserving original request key.",
        existing: preserved.intent ?? undefined,
      };
    }

    const liveMap = this.bucketMap(live.bk);
    const settledRecord: FinancialIntentRecord = { ...live.entry.record };
    liveMap.delete(live.sk);
    if (liveMap.size === 0) this.coord!.entries.delete(live.bk);
    this.tombstoneMap(live.bk).set(live.sk, {
      settlement: "definitive_failure",
      record: settledRecord,
    });
    this.bumpSlotSeq(live.bk, live.sk);
    trackCoordinator(this.coord!);

    const flushed = this.flushBucket(
      token.actorId.toLowerCase(),
      token.instituteId.toLowerCase(),
      { target: { slotKey: live.sk, intentId: settledRecord.intentId } },
    );
    if (!flushed.ok) return flushed;
    return { ok: true, intent: null };
  }

  get(scope: FinancialIntentScope): Readonly<FinancialIntentRecord> | null {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return null;
    if (!this.checkEligibility(normalized.value.actorId, "read").ok)
      return null;
    if (!this.coord) return null;
    const bk = bucketKeyFor(
      normalized.value.actorId,
      normalized.value.instituteId,
    );
    const sk = slotKeyFor(
      normalized.value.operation,
      normalized.value.intentKey,
    );
    const sync = this.syncBucket(
      normalized.value.actorId,
      normalized.value.instituteId,
    );
    if (!sync.ok) {
      const fallback = this.coord.entries.get(bk)?.get(sk);
      return fallback ? freezeCopy(fallback.record) : null;
    }
    const found = sync.entries.get(sk);
    return found ? freezeCopy(found.record) : null;
  }

  listForInstitute(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    const a = normalizeUuid(actorId);
    const i = normalizeUuid(instituteId);
    if (!a || !i) return [];
    if (!this.checkEligibility(a, "read").ok) return [];
    if (!this.coord) return [];
    const bk = bucketKeyFor(a, i);
    const sync = this.syncBucket(a, i);
    const src = sync.ok ? sync.entries : this.coord.entries.get(bk);
    return src ? Array.from(src.values(), (e) => freezeCopy(e.record)) : [];
  }

  listUncertain(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    return this.listForInstitute(actorId, instituteId).filter(
      (r) => r.status === "uncertain",
    );
  }
}
