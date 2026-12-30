// ---------------------------------------------------------------------------
// Financial request-key & idempotency intent lifecycle (Step A2.2 / M4).
//
// Generic client-side intent state machine aligned with
// fee_private.financial_idempotency_requests (000700 + 000800).
// Operation-specific SQL parameter adapters belong in their respective
// Phase 06C integration modules (not duplicated here).
//
// HONEST SAFETY BOUNDARY:
//   - Client safeguards DO NOT make financial writes end-to-end safe or
//     approved for production activation.
//   - Human backend engineer owns H1 (fee_rules.note), authoritative
//     uncertain-transaction / request-key outcome lookup, cross-device
//     duplicate-payment protection, and hosted DB/DR verification.
//   - sessionStorage survives same-tab reloads only — NOT tab closure,
//     browser restart, incognito teardown, eviction, or logout.
//   - Logout cleanup isolates client metadata between accounts; it does NOT
//     cancel, settle, or recover any in-flight or uncertain DB transaction.
//   - Random request keys do NOT prevent duplicate real-world payments across
//     separate intents, tabs, browsers, or devices.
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

const OPERATION_SET = new Set<string>(FINANCIAL_OPERATIONS);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Strict format emitted by createRequestKey() (UUID v4 or 32-hex CSPRNG fallback).
const GENERATED_KEY_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/;
const SQL_REQUEST_KEY_RE = /^\S{8,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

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

export type IntentStatus = "pending" | "in_flight" | "uncertain";

export type FinancialIntentScope = {
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  /** Strictly opaque UUID minted via createOpaqueIntentKey(). */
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
  persistenceMode: "session" | "blocked";
  storageAvailable: boolean;
  corruptedBucketDetected: boolean;
  pendingStickySync: boolean;
  crossTabCoordination: "web_locks" | "unavailable";
  writeReady: boolean;
  warning: string | null;
};

export type AcquireIntentResult<T = unknown> =
  | {
      ok: true;
      reused: boolean;
      intent: Readonly<FinancialIntentRecord>;
      /** Validated deeply immutable payload snapshot — send THIS to the RPC. */
      snapshot: Readonly<T>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason:
        | "invalid_scope"
        | "invalid_payload"
        | "no_active_session"
        | "stale_session"
        | "actor_mismatch"
        | "intent_changed"
        | "storage_unavailable"
        | "corrupted_pending_state"
        | "payload_conflict";
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type BeginAttemptResult<T = unknown> =
  | {
      ok: true;
      token: AttemptToken;
      /** Validated deeply immutable payload snapshot — send THIS to the RPC. */
      snapshot: Readonly<T>;
      intent: Readonly<FinancialIntentRecord>;
      health: IntentPersistenceHealth;
    }
  | {
      ok: false;
      reason:
        | "invalid_scope"
        | "invalid_payload"
        | "no_active_session"
        | "stale_session"
        | "actor_mismatch"
        | "intent_changed"
        | "storage_unavailable"
        | "corrupted_pending_state"
        | "missing_intent"
        | "already_in_flight"
        | "payload_conflict";
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type TransitionResult =
  | {
      ok: true;
      intent: Readonly<FinancialIntentRecord> | null;
    }
  | {
      ok: false;
      reason:
        | "no_active_session"
        | "stale_session"
        | "actor_mismatch"
        | "stale_token"
        | "invalid_state"
        | "uncertain_preserved"
        | "storage_unavailable"
        | "corrupted_pending_state";
      message: string;
      existing?: Readonly<FinancialIntentRecord>;
    };

export type IntentOutcomeDisposition =
  "committed" | "definitive_failure" | "conflict_needs_reconcile" | "uncertain";

// ---------------------------------------------------------------------------
// Centralized authenticated session lifecycle (shared across all managers)
// ---------------------------------------------------------------------------

let globalSessionEpoch = 1;
let globalActiveActorId: string | null = null;
let globalSlotGeneration = 0;
const slotGenerations = new Map<string, number>();
const liveManagers = new Set<FinancialIntentManager>();
const liveInFlightAttempts = new Set<string>();
let sharedManager: FinancialIntentManager | null = null;

function bucketKeyFor(actorId: string, instituteId: string): string {
  return `${INTENT_STORAGE_PREFIX}${actorId}:${instituteId}`;
}

function slotKeyFor(operation: FinancialOperation, intentKey: string): string {
  return `${operation}::${intentKey}`;
}

function slotGenKey(
  actorId: string,
  instituteId: string,
  operation: FinancialOperation,
  intentKey: string,
): string {
  return `${actorId}:${instituteId}:${operation}:${intentKey}`;
}

function bumpSlotGeneration(
  actorId: string,
  instituteId: string,
  operation: FinancialOperation,
  intentKey: string,
): void {
  globalSlotGeneration += 1;
  slotGenerations.set(
    slotGenKey(actorId, instituteId, operation, intentKey),
    globalSlotGeneration,
  );
}

function getSlotGeneration(
  actorId: string,
  instituteId: string,
  operation: FinancialOperation,
  intentKey: string,
): number {
  return (
    slotGenerations.get(
      slotGenKey(actorId, instituteId, operation, intentKey),
    ) ?? 0
  );
}

function liveAttemptKey(
  actorId: string,
  instituteId: string,
  operation: FinancialOperation,
  intentKey: string,
  attemptId: string,
): string {
  return `${actorId}:${instituteId}:${operation}:${intentKey}:${attemptId}`;
}

export function getFinancialSessionState(): {
  sessionEpoch: number;
  activeActorId: string | null;
} {
  return {
    sessionEpoch: globalSessionEpoch,
    activeActorId: globalActiveActorId,
  };
}

/**
 * Binds the explicitly authenticated actor UUID. Switching actors increments
 * the epoch and resets in-memory manager state.
 */
export function activateFinancialSession(actorId: string): number {
  const normalized = normalizeUuid(actorId);
  if (!normalized) {
    throw new TypeError("Authenticated actor ID must be a valid UUID.");
  }
  if (globalActiveActorId !== normalized) {
    globalSessionEpoch += 1;
    globalActiveActorId = normalized;
    liveInFlightAttempts.clear();
    slotGenerations.clear();
    for (const mgr of liveManagers) {
      mgr.resetMemoryOnly();
    }
  }
  return globalSessionEpoch;
}

/**
 * Auth/session teardown ONLY — NOT transaction settlement or reconciliation.
 * Increments epoch, clears active actor and live in-memory state, and purges
 * persisted client intent metadata so another account cannot access it.
 */
export function invalidateFinancialSession(
  storage: StorageLike | null = defaultSessionStorage(),
): number {
  globalSessionEpoch += 1;
  globalActiveActorId = null;
  liveInFlightAttempts.clear();
  slotGenerations.clear();
  for (const mgr of liveManagers) {
    mgr.resetMemoryOnly();
  }
  purgePersistedSessionMetadata(storage);
  return globalSessionEpoch;
}

/**
 * Test helper: clears volatile in-memory registries to simulate a full tab
 * reload while preserving sessionStorage contents.
 */
export function __resetLiveAttemptsForReloadTest(): void {
  liveInFlightAttempts.clear();
  slotGenerations.clear();
}

export function getSharedFinancialIntentManager(): FinancialIntentManager {
  if (!sharedManager) {
    sharedManager = new FinancialIntentManager();
  }
  return sharedManager;
}

// ---------------------------------------------------------------------------
// Validators & opaque key generators
// ---------------------------------------------------------------------------

/** Validates a key against PostgreSQL SQL constraints (8..128 non-whitespace). */
export function isValidRequestKey(key: unknown): key is string {
  return typeof key === "string" && SQL_REQUEST_KEY_RE.test(key);
}

/** Validates a key strictly matches this client's CSPRNG generated format. */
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

/** Generates a strictly opaque non-PII intent slot identifier. */
export function createOpaqueIntentKey(): string {
  return createRequestKey();
}

/** Enforces genuinely opaque generated identifiers (zero names/emails/phones). */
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

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return Number.isFinite(Date.parse(value));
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

// ---------------------------------------------------------------------------
// Deep immutable snapshot, generic contract boundary & SHA-256 fingerprinting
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
          throw new TypeError(
            "Array elements must not be undefined; use null explicitly.",
          );
        }
        cloned.push(cloneAndValidateValue(item, seen));
      }
      return Object.freeze(cloned);
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(
        "Only plain objects, arrays and JSON primitives may be included in payloads.",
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

/**
 * Generic RPC contract boundary check ONLY (no duplicated business-rule engine):
 *  - Payload must be a plain object.
 *  - Caller-supplied p_request_key / request_key is forbidden so callers
 *    cannot override the manager-generated requestKey.
 *  - Any institute identifier field must match scope.instituteId.
 *
 * Operation-specific parameter validation belongs in each Phase 06C adapter.
 */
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
      message:
        "Caller-supplied request keys are not allowed; use the manager-generated key.",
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
// Conservative error classification (never prematurely releases keys)
// ---------------------------------------------------------------------------

/**
 * Releases a request key ONLY when the FIRST, never-uncertain attempt received
 * a reliable definitive rejection (never gateway/5xx/408/429 or ambiguous 22023).
 */
export function classifyIntentError(
  err: FeeError,
  context?: { everUncertain?: boolean; attemptCount?: number },
): IntentOutcomeDisposition {
  if (context?.everUncertain || (context?.attemptCount ?? 0) > 1) {
    return "uncertain";
  }
  if (
    typeof err.httpStatus === "number" &&
    (err.httpStatus >= 500 || err.httpStatus === 408 || err.httpStatus === 429)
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
// Best-effort cross-tab coordination (Web Locks API, optional fail-closed)
// ---------------------------------------------------------------------------

export function getCrossTabCoordinationMode(): "web_locks" | "unavailable" {
  if (
    typeof globalThis.navigator !== "undefined" &&
    typeof globalThis.navigator.locks?.request === "function"
  ) {
    return "web_locks";
  }
  return "unavailable";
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
        message:
          "Cross-tab coordination is unavailable in this browser. Close other MyFeeDesk tabs before submitting financial actions.",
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
      message:
        "This financial action is already running in another tab. Wait for it to finish and check recent records.",
    };
  }
  return { ok: true, value: result as T };
}

// ---------------------------------------------------------------------------
// Storage adapter helpers & strict invariant-checked envelope reconstruction
// ---------------------------------------------------------------------------

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Auth-layer cleanup ONLY — purges persisted client intent metadata across
 * all actors/institutes on logout/expiry. NEVER settles or reconciles any
 * database transaction.
 */
function purgePersistedSessionMetadata(storage: StorageLike | null): void {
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
    // Storage may be blocked during teardown; never throw on logout.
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
  if (!isValidIsoTimestamp(r.createdAt) || !isValidIsoTimestamp(r.updatedAt)) {
    return null;
  }
  if (Date.parse(r.createdAt) > Date.parse(r.updatedAt)) return null;

  // Reject impossible state-machine combinations.
  if (
    r.status === "pending" &&
    (r.attemptCount !== 0 ||
      r.attemptId !== null ||
      r.everUncertain ||
      r.lastErrorKind !== undefined ||
      r.lastErrorCode !== undefined)
  ) {
    return null;
  }
  if (
    r.status === "in_flight" &&
    (r.attemptCount < 1 || r.attemptId === null)
  ) {
    return null;
  }
  if (r.status === "uncertain" && (r.attemptCount < 1 || !r.everUncertain)) {
    return null;
  }
  if (r.stateVersion < r.attemptCount + 1) return null;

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

// ---------------------------------------------------------------------------
// FinancialIntentManager (minimal, strict CAS, sticky-uncertainty-safe)
// ---------------------------------------------------------------------------

export class FinancialIntentManager {
  private readonly storage: StorageLike | null;
  private readonly now: () => Date;
  private readonly corruptedBuckets = new Set<string>();
  // In-memory sticky latch: guarantees failed uncertainty persistence can
  // NEVER let a subsequent error erase uncertainty or allow a replacement key.
  private readonly stickyUncertain = new Map<
    string,
    Map<string, FinancialIntentRecord>
  >();
  private readonly pendingSyncBuckets = new Set<string>();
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
        "Session recovery storage is unavailable. Financial submissions are blocked until recovery storage works.";
    }
    liveManagers.add(this);
  }

  dispose(): void {
    liveManagers.delete(this);
    this.resetMemoryOnly();
  }

  resetMemoryOnly(): void {
    this.corruptedBuckets.clear();
    this.stickyUncertain.clear();
    this.pendingSyncBuckets.clear();
  }

  getHealth(actorId?: string, instituteId?: string): IntentPersistenceHealth {
    let corrupted = this.corruptedBuckets.size > 0;
    let pendingSync = this.pendingSyncBuckets.size > 0;
    if (actorId && instituteId) {
      const a = normalizeUuid(actorId);
      const i = normalizeUuid(instituteId);
      if (a && i) {
        const bk = bucketKeyFor(a, i);
        corrupted = this.corruptedBuckets.has(bk);
        pendingSync = this.pendingSyncBuckets.has(bk);
      }
    }
    const writeReady = this.storageUsable && !corrupted && !pendingSync;
    return {
      persistenceMode: writeReady ? "session" : "blocked",
      storageAvailable: this.storageUsable,
      corruptedBucketDetected: corrupted,
      pendingStickySync: pendingSync,
      crossTabCoordination: getCrossTabCoordinationMode(),
      writeReady,
      warning: corrupted
        ? "Corrupted pending-request metadata was detected. Financial submissions are blocked until verified against backend records."
        : pendingSync
          ? "Unresolved transaction state has not finished syncing to recovery storage. Wait until storage recovers before continuing."
          : this.storageWarning,
    };
  }

  private setStickyUncertain(record: FinancialIntentRecord): void {
    const bk = bucketKeyFor(record.actorId, record.instituteId);
    let m = this.stickyUncertain.get(bk);
    if (!m) {
      m = new Map();
      this.stickyUncertain.set(bk, m);
    }
    m.set(slotKeyFor(record.operation, record.intentKey), {
      ...record,
      status: "uncertain",
      everUncertain: true,
    });
  }

  private checkSessionAndActor(
    actorId: string,
    capturedEpoch?: number,
  ):
    | { ok: true }
    | {
        ok: false;
        reason: "no_active_session" | "stale_session" | "actor_mismatch";
        message: string;
      } {
    if (capturedEpoch !== undefined && capturedEpoch !== globalSessionEpoch) {
      return {
        ok: false,
        reason: "stale_session",
        message:
          "Session changed before this financial action could proceed. Reload and verify current access.",
      };
    }
    if (globalActiveActorId === null) {
      return {
        ok: false,
        reason: "no_active_session",
        message:
          "An active authenticated session is required for financial intent access.",
      };
    }
    if (globalActiveActorId !== actorId) {
      return {
        ok: false,
        reason: "actor_mismatch",
        message:
          "Authenticated account does not match the intent actor. Action blocked for safety.",
      };
    }
    return { ok: true };
  }

  private markCorrupted(
    bucketKey: string,
    message: string,
  ): {
    ok: false;
    reason: "corrupted_pending_state";
    message: string;
  } {
    this.corruptedBuckets.add(bucketKey);
    this.storageWarning = message;
    return { ok: false, reason: "corrupted_pending_state", message };
  }

  private readFreshBucket(
    actorId: string,
    instituteId: string,
  ):
    | { ok: true; bucket: Map<string, FinancialIntentRecord> }
    | {
        ok: false;
        reason: "storage_unavailable" | "corrupted_pending_state";
        message: string;
      } {
    const bk = bucketKeyFor(actorId, instituteId);
    if (this.corruptedBuckets.has(bk)) {
      return {
        ok: false,
        reason: "corrupted_pending_state",
        message:
          "Corrupted pending-request metadata was detected. New submissions are blocked until backend records are verified.",
      };
    }
    if (!this.storage) {
      return {
        ok: false,
        reason: "storage_unavailable",
        message:
          "Session recovery storage is unavailable. Financial submissions are blocked for safety.",
      };
    }

    let rawText: string | null;
    try {
      rawText = this.storage.getItem(bk);
    } catch {
      this.storageUsable = false;
      this.storageWarning =
        "Session recovery storage could not be read. Financial submissions are blocked for safety.";
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.storageWarning,
      };
    }

    const bucket = new Map<string, FinancialIntentRecord>();
    let needsPersist = false;

    if (rawText !== null) {
      // Empty or whitespace-only stored value is CORRUPT (not missing!).
      if (rawText.trim() === "") {
        return this.markCorrupted(
          bk,
          "Corrupted empty pending-request entry was detected. New submissions are blocked until backend records are verified.",
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return this.markCorrupted(
          bk,
          "Corrupted pending-request metadata was detected. New submissions are blocked until backend records are verified.",
        );
      }

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !hasOnlyKeys(
          parsed as Record<string, unknown>,
          ALLOWED_ENVELOPE_KEYS,
        ) ||
        (parsed as Partial<PersistedEnvelope>).schemaVersion !==
          INTENT_SCHEMA_VERSION ||
        normalizeUuid((parsed as Partial<PersistedEnvelope>).actorId) !==
          actorId ||
        normalizeUuid((parsed as Partial<PersistedEnvelope>).instituteId) !==
          instituteId ||
        !Array.isArray((parsed as Partial<PersistedEnvelope>).intents)
      ) {
        return this.markCorrupted(
          bk,
          "Corrupted pending-request envelope was detected. New submissions are blocked until backend records are verified.",
        );
      }

      const seenIntentIds = new Set<string>();
      const seenRequestKeys = new Set<string>();

      for (const item of (parsed as PersistedEnvelope).intents) {
        const clean = reconstructPersistedRecord(item, actorId, instituteId);
        if (!clean) {
          return this.markCorrupted(
            bk,
            "Corrupted pending-request entry was detected. New submissions are blocked until backend records are verified.",
          );
        }
        const sk = slotKeyFor(clean.operation, clean.intentKey);
        if (
          bucket.has(sk) ||
          seenIntentIds.has(clean.intentId) ||
          seenRequestKeys.has(clean.requestKey)
        ) {
          return this.markCorrupted(
            bk,
            "Conflicting duplicate pending-request entries were detected. New submissions are blocked until backend records are verified.",
          );
        }
        seenIntentIds.add(clean.intentId);
        seenRequestKeys.add(clean.requestKey);

        const isLiveInTab =
          clean.attemptId !== null &&
          liveInFlightAttempts.has(
            liveAttemptKey(
              clean.actorId,
              clean.instituteId,
              clean.operation,
              clean.intentKey,
              clean.attemptId,
            ),
          );
        const normalized: FinancialIntentRecord =
          clean.status === "in_flight" && !isLiveInTab
            ? {
                ...clean,
                status: "uncertain",
                everUncertain: true,
                stateVersion: clean.stateVersion + 1,
              }
            : clean;
        if (normalized !== clean) needsPersist = true;
        bucket.set(sk, normalized);
      }
    }

    // Re-apply sticky in-memory uncertainty latches so a prior failed persist
    // can NEVER revert to stale pre-failure storage data.
    const sticky = this.stickyUncertain.get(bk);
    if (sticky) {
      for (const [sk, stickyRec] of sticky.entries()) {
        const stored = bucket.get(sk);
        if (
          !stored ||
          stored.intentId !== stickyRec.intentId ||
          !stored.everUncertain ||
          stored.stateVersion < stickyRec.stateVersion
        ) {
          bucket.set(sk, { ...stickyRec });
          needsPersist = true;
        }
      }
    }

    this.storageUsable = true;
    if (needsPersist) {
      const persisted = this.persistBucket(actorId, instituteId, bucket);
      if (!persisted.ok) return persisted;
      // Only clear pending sync & sticky records once storage accepted them.
      this.pendingSyncBuckets.delete(bk);
      this.stickyUncertain.delete(bk);
    }

    return { ok: true, bucket };
  }

  private persistBucket(
    actorId: string,
    instituteId: string,
    bucket: Map<string, FinancialIntentRecord>,
  ):
    | { ok: true }
    | { ok: false; reason: "storage_unavailable"; message: string } {
    if (!this.storage) {
      return {
        ok: false,
        reason: "storage_unavailable",
        message:
          "Session recovery storage is unavailable. Financial submissions are blocked for safety.",
      };
    }
    const bk = bucketKeyFor(actorId, instituteId);
    try {
      if (bucket.size === 0) {
        this.storage.removeItem(bk);
      } else {
        const envelope: PersistedEnvelope = {
          schemaVersion: INTENT_SCHEMA_VERSION,
          actorId,
          instituteId,
          intents: Array.from(bucket.values()),
        };
        this.storage.setItem(bk, JSON.stringify(envelope));
      }
      this.storageUsable = true;
      this.storageWarning = null;
      return { ok: true };
    } catch {
      this.storageUsable = false;
      this.storageWarning =
        "Session recovery storage write failed. Financial submissions are blocked until recovery storage works.";
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.storageWarning,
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
    const preAuth = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!preAuth.ok) return preAuth;

    let snapshot: Readonly<T>;
    try {
      snapshot = freezeSubmissionPayload(rawPayload);
    } catch (err) {
      return {
        ok: false,
        reason: "invalid_payload",
        message:
          err instanceof Error
            ? err.message
            : "Financial payload failed validation.",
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

    // Capture expected intent identity BEFORE async hashing (A21-H01).
    const preBucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!preBucketRes.ok) return preBucketRes;
    const sk = slotKeyFor(s.operation, s.intentKey);
    const preExisting = preBucketRes.bucket.get(sk);
    const expectedGen = getSlotGeneration(
      s.actorId,
      s.instituteId,
      s.operation,
      s.intentKey,
    );
    const expectedIntentId = preExisting?.intentId ?? null;
    const expectedVersion = preExisting?.stateVersion ?? 0;

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    // Revalidate session, actor, slot generation and intent identity AFTER await.
    const postAuth = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!postAuth.ok) return postAuth;
    if (
      getSlotGeneration(s.actorId, s.instituteId, s.operation, s.intentKey) !==
      expectedGen
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message:
          "This financial intent changed while preparing the request. Review current status before continuing.",
      };
    }

    const bucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const bucket = bucketRes.bucket;
    const existing = bucket.get(sk);
    if (
      (existing?.intentId ?? null) !== expectedIntentId ||
      (existing?.stateVersion ?? 0) !== expectedVersion
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message:
          "This financial intent changed while preparing the request. Review current status before continuing.",
        ...(existing ? { existing: freezeCopy(existing) } : {}),
      };
    }

    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        return {
          ok: false,
          reason: "payload_conflict",
          message:
            "A previous request for this action has not been confirmed yet. Retry the original request or verify backend records before changing details.",
          existing: freezeCopy(existing),
        };
      }
      return {
        ok: true,
        reused: true,
        intent: freezeCopy(existing),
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
    bucket.set(sk, record);
    const persisted = this.persistBucket(s.actorId, s.instituteId, bucket);
    if (!persisted.ok) return persisted;
    bumpSlotGeneration(s.actorId, s.instituteId, s.operation, s.intentKey);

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
    const preAuth = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!preAuth.ok) return preAuth;

    let snapshot: Readonly<T>;
    try {
      snapshot = freezeSubmissionPayload(rawPayload);
    } catch (err) {
      return {
        ok: false,
        reason: "invalid_payload",
        message:
          err instanceof Error
            ? err.message
            : "Financial payload failed validation.",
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

    // Capture expected intent identity BEFORE async hashing (A21-H01).
    const preBucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!preBucketRes.ok) return preBucketRes;
    const sk = slotKeyFor(s.operation, s.intentKey);
    const preExisting = preBucketRes.bucket.get(sk);
    if (!preExisting) {
      return {
        ok: false,
        reason: "missing_intent",
        message: "No prepared request key exists for this action.",
      };
    }
    if (preExisting.status === "in_flight") {
      return {
        ok: false,
        reason: "already_in_flight",
        message:
          "This request is already being submitted. Wait for confirmation before trying again.",
        existing: freezeCopy(preExisting),
      };
    }
    const expectedGen = getSlotGeneration(
      s.actorId,
      s.instituteId,
      s.operation,
      s.intentKey,
    );
    const expectedIntentId = preExisting.intentId;
    const expectedAttemptId = preExisting.attemptId;
    const expectedVersion = preExisting.stateVersion;

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    // Revalidate session, actor, slot generation and intent identity AFTER await.
    const postAuth = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!postAuth.ok) return postAuth;
    if (
      getSlotGeneration(s.actorId, s.instituteId, s.operation, s.intentKey) !==
      expectedGen
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message:
          "This financial intent changed while preparing submission. Review current status before continuing.",
      };
    }

    const bucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const bucket = bucketRes.bucket;
    const existing = bucket.get(sk);
    if (!existing) {
      return {
        ok: false,
        reason: "intent_changed",
        message:
          "The prepared financial intent no longer exists. Verify recent records before retrying.",
      };
    }
    if (
      existing.intentId !== expectedIntentId ||
      existing.attemptId !== expectedAttemptId ||
      existing.stateVersion !== expectedVersion
    ) {
      return {
        ok: false,
        reason: "intent_changed",
        message:
          "This financial intent changed while preparing submission. Review current status before continuing.",
        existing: freezeCopy(existing),
      };
    }
    if (existing.payloadHash !== payloadHash) {
      return {
        ok: false,
        reason: "payload_conflict",
        message:
          "Request details changed from the frozen intent. Do not reuse this request key.",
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

    const attemptId = createRequestKey();
    const updated: FinancialIntentRecord = {
      ...existing,
      status: "in_flight",
      attemptId,
      attemptCount: existing.attemptCount + 1,
      stateVersion: existing.stateVersion + 1,
      sessionEpoch: capturedEpoch,
      updatedAt: this.now().toISOString(),
    };
    bucket.set(sk, updated);
    const persisted = this.persistBucket(s.actorId, s.instituteId, bucket);
    if (!persisted.ok) return persisted;

    liveInFlightAttempts.add(
      liveAttemptKey(
        updated.actorId,
        updated.instituteId,
        updated.operation,
        updated.intentKey,
        attemptId,
      ),
    );
    bumpSlotGeneration(s.actorId, s.instituteId, s.operation, s.intentKey);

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

  private validateTokenForTransition(token: AttemptToken):
    | {
        ok: true;
        bucket: Map<string, FinancialIntentRecord>;
        sk: string;
        existing: FinancialIntentRecord;
      }
    | Extract<TransitionResult, { ok: false }> {
    const auth = this.checkSessionAndActor(token.actorId, token.sessionEpoch);
    if (!auth.ok) return auth;

    const bucketRes = this.readFreshBucket(token.actorId, token.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const sk = slotKeyFor(token.operation, token.intentKey);
    const existing = bucketRes.bucket.get(sk);
    if (
      !existing ||
      existing.intentId !== token.intentId ||
      existing.requestKey !== token.requestKey ||
      existing.payloadHash !== token.payloadHash ||
      existing.attemptId !== token.attemptId
    ) {
      return {
        ok: false,
        reason: "stale_token",
        message:
          "Callback ignored because it does not match the current pending attempt.",
        ...(existing ? { existing: freezeCopy(existing) } : {}),
      };
    }
    return { ok: true, bucket: bucketRes.bucket, sk, existing };
  }

  markUncertain(
    token: AttemptToken,
    error?: Pick<FeeError, "kind" | "code">,
  ): TransitionResult {
    const check = this.validateTokenForTransition(token);
    if (!check.ok) return check;
    if (check.existing.status !== "in_flight") {
      return {
        ok: false,
        reason: "invalid_state",
        message: "Only an in-flight attempt can be marked uncertain.",
        existing: freezeCopy(check.existing),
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
      ...check.existing,
      status: "uncertain",
      everUncertain: true,
      stateVersion: check.existing.stateVersion + 1,
      updatedAt: this.now().toISOString(),
      ...(safeKind !== undefined ? { lastErrorKind: safeKind } : {}),
      ...(safeCode !== undefined ? { lastErrorCode: safeCode } : {}),
    };

    // Set sticky latch + clear live attempt BEFORE attempting storage write so
    // a failed persist can NEVER let a subsequent callback erase uncertainty.
    this.setStickyUncertain(updated);
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    bumpSlotGeneration(
      token.actorId,
      token.instituteId,
      token.operation,
      token.intentKey,
    );

    const bk = bucketKeyFor(token.actorId, token.instituteId);
    check.bucket.set(check.sk, updated);
    const persisted = this.persistBucket(
      token.actorId,
      token.instituteId,
      check.bucket,
    );
    if (!persisted.ok) {
      this.pendingSyncBuckets.add(bk);
      return persisted;
    }
    this.stickyUncertain.get(bk)?.delete(check.sk);
    if (this.stickyUncertain.get(bk)?.size === 0) {
      this.stickyUncertain.delete(bk);
      this.pendingSyncBuckets.delete(bk);
    }
    return { ok: true, intent: freezeCopy(updated) };
  }

  markCommitted(token: AttemptToken): TransitionResult {
    const check = this.validateTokenForTransition(token);
    if (!check.ok) return check;
    if (check.existing.status !== "in_flight") {
      return {
        ok: false,
        reason: "invalid_state",
        message: "Only the active in-flight attempt can mark commit.",
        existing: freezeCopy(check.existing),
      };
    }

    const bk = bucketKeyFor(token.actorId, token.instituteId);
    check.bucket.delete(check.sk);
    const persisted = this.persistBucket(
      token.actorId,
      token.instituteId,
      check.bucket,
    );
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    bumpSlotGeneration(
      token.actorId,
      token.instituteId,
      token.operation,
      token.intentKey,
    );
    if (!persisted.ok) {
      this.pendingSyncBuckets.add(bk);
      return persisted;
    }
    this.stickyUncertain.get(bk)?.delete(check.sk);
    return { ok: true, intent: null };
  }

  markDefinitiveFailure(token: AttemptToken, err: FeeError): TransitionResult {
    const check = this.validateTokenForTransition(token);
    if (!check.ok) return check;
    if (check.existing.status !== "in_flight") {
      return {
        ok: false,
        reason: "invalid_state",
        message: "Only the active in-flight attempt can settle an error.",
        existing: freezeCopy(check.existing),
      };
    }

    const disposition = classifyIntentError(err, {
      everUncertain: check.existing.everUncertain,
      attemptCount: check.existing.attemptCount,
    });

    const bk = bucketKeyFor(token.actorId, token.instituteId);
    if (disposition !== "definitive_failure") {
      const safeKind = ALLOWED_ERROR_KINDS.has(err.kind) ? err.kind : undefined;
      const safeCode =
        err.code && ALLOWED_ERROR_CODES.has(err.code) ? err.code : undefined;
      const preserved: FinancialIntentRecord = {
        ...check.existing,
        status: "uncertain",
        everUncertain: true,
        stateVersion: check.existing.stateVersion + 1,
        updatedAt: this.now().toISOString(),
        ...(safeKind !== undefined ? { lastErrorKind: safeKind } : {}),
        ...(safeCode !== undefined ? { lastErrorCode: safeCode } : {}),
      };
      this.setStickyUncertain(preserved);
      liveInFlightAttempts.delete(
        liveAttemptKey(
          token.actorId,
          token.instituteId,
          token.operation,
          token.intentKey,
          token.attemptId,
        ),
      );
      bumpSlotGeneration(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
      );
      check.bucket.set(check.sk, preserved);
      const persisted = this.persistBucket(
        token.actorId,
        token.instituteId,
        check.bucket,
      );
      if (!persisted.ok) {
        this.pendingSyncBuckets.add(bk);
        return persisted;
      }
      this.stickyUncertain.get(bk)?.delete(check.sk);
      if (this.stickyUncertain.get(bk)?.size === 0) {
        this.stickyUncertain.delete(bk);
        this.pendingSyncBuckets.delete(bk);
      }
      return {
        ok: false,
        reason: "uncertain_preserved",
        message:
          "Earlier commit outcome is not disproven. Preserving original request key until confirmed or reconciled by the backend.",
        existing: freezeCopy(preserved),
      };
    }

    check.bucket.delete(check.sk);
    const persisted = this.persistBucket(
      token.actorId,
      token.instituteId,
      check.bucket,
    );
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    bumpSlotGeneration(
      token.actorId,
      token.instituteId,
      token.operation,
      token.intentKey,
    );
    if (!persisted.ok) {
      this.pendingSyncBuckets.add(bk);
      return persisted;
    }
    return { ok: true, intent: null };
  }

  get(scope: FinancialIntentScope): Readonly<FinancialIntentRecord> | null {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return null;
    if (!this.checkSessionAndActor(normalized.value.actorId).ok) return null;
    const bucketRes = this.readFreshBucket(
      normalized.value.actorId,
      normalized.value.instituteId,
    );
    if (!bucketRes.ok) {
      // Surface sticky uncertain record even if storage is currently degraded.
      const sticky = this.stickyUncertain
        .get(
          bucketKeyFor(normalized.value.actorId, normalized.value.instituteId),
        )
        ?.get(
          slotKeyFor(normalized.value.operation, normalized.value.intentKey),
        );
      return sticky ? freezeCopy(sticky) : null;
    }
    const existing = bucketRes.bucket.get(
      slotKeyFor(normalized.value.operation, normalized.value.intentKey),
    );
    return existing ? freezeCopy(existing) : null;
  }

  listForInstitute(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    const a = normalizeUuid(actorId);
    const i = normalizeUuid(instituteId);
    if (!a || !i) return [];
    if (!this.checkSessionAndActor(a).ok) return [];
    const bucketRes = this.readFreshBucket(a, i);
    if (!bucketRes.ok) {
      const sticky = this.stickyUncertain.get(bucketKeyFor(a, i));
      return sticky ? Array.from(sticky.values()).map(freezeCopy) : [];
    }
    return Array.from(bucketRes.bucket.values()).map(freezeCopy);
  }

  listUncertain(
    actorId: string,
    instituteId: string,
  ): Readonly<FinancialIntentRecord>[] {
    return this.listForInstitute(actorId, instituteId).filter(
      (item) => item.status === "uncertain",
    );
  }
}
