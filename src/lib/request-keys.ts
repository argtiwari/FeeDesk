// ---------------------------------------------------------------------------
// Financial request-key & idempotency intent lifecycle (Step A2.1 / M4).
//
// Validated against fee_private.financial_idempotency_requests in:
//   - 20261229000700_fee_generation_foundation.sql (10 operations)
//   - 20261230000800_payment_ledger.sql (6 operations)
//
// HONEST SAFETY BOUNDARY — READ BEFORE INTEGRATING ANY FINANCIAL WRITE:
//   - Client safeguards implemented here DO NOT by themselves make financial
//     writes end-to-end safe or approved for production activation.
//   - Authoritative uncertain-transaction recovery, request-key outcome
//     lookup, duplicate-payment prevention across devices/browsers, and H1
//     fee-rule confidentiality are backend responsibilities owned by the human
//     backend engineer.
//   - sessionStorage survives SAME-TAB reloads ONLY. It does NOT guarantee
//     recovery across tab closure, browser restart, incognito teardown,
//     storage eviction, disabled storage, or logout.
//   - Logout cleanup clears client metadata to prevent stale reuse by another
//     account; it does NOT recover or cancel an in-flight/uncertain DB write.
//   - Random request keys do NOT prevent duplicate real-world payments across
//     separate intents, tabs, browsers, or devices.
//   - Because no authoritative backend request-key outcome lookup RPC exists
//     yet, boolean-only reconciliation helpers are intentionally omitted. An
//     uncertain or corrupted intent stays BLOCKED from replacement key creation
//     until retried with its original frozen snapshot/requestKey and confirmed
//     committed by the server (or resolved via a future backend recovery flow).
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
const REQUEST_KEY_RE = /^\S{8,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const OPAQUE_SLOT_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const LONG_DIGITS_RE = /\d{8,}/;
const PERIOD_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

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

export type IntentStatus = "pending" | "in_flight" | "uncertain";

export type FinancialIntentScope = {
  actorId: string;
  instituteId: string;
  operation: FinancialOperation;
  /** Opaque non-PII identifier (UUID or lowercase slug without 8+ digits). */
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
        | "stale_session"
        | "actor_mismatch"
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
        | "stale_session"
        | "actor_mismatch"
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
        | "stale_session"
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
// Centralized session lifecycle (shared epoch across all managers)
// ---------------------------------------------------------------------------

let globalSessionEpoch = 1;
let globalActiveActorId: string | null = null;
const liveManagers = new Set<FinancialIntentManager>();
const liveInFlightAttempts = new Set<string>();
let sharedManager: FinancialIntentManager | null = null;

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
 * Binds the active authenticated actor UUID. Switching actors increments the
 * global session epoch and clears all in-memory manager state so delayed
 * callbacks from the prior account cannot touch the new account.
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
    for (const mgr of liveManagers) {
      mgr.resetMemoryOnly();
    }
  }
  return globalSessionEpoch;
}

/**
 * Invalidates the active session epoch, clears all live managers, and purges
 * persisted client intent metadata.
 *
 * NOTE: This prevents stale browser callbacks/accounts from reusing client
 * metadata. It does NOT provide authoritative recovery of an uncertain
 * database transaction.
 */
export function invalidateFinancialSession(
  storage: StorageLike | null = defaultSessionStorage(),
): number {
  globalSessionEpoch += 1;
  globalActiveActorId = null;
  liveInFlightAttempts.clear();
  for (const mgr of liveManagers) {
    mgr.resetMemoryOnly();
  }
  clearAllPersistedFinancialIntents(storage);
  return globalSessionEpoch;
}

/**
 * Returns the single shared manager instance for production browser code.
 */
/**
 * Test/lifecycle helper: resets module-level live in-flight registry to mimic
 * a full browser tab reload (where module memory starts empty while
 * sessionStorage persists).
 */
export function __resetLiveAttemptsForReloadTest(): void {
  liveInFlightAttempts.clear();
}

export function getSharedFinancialIntentManager(): FinancialIntentManager {
  if (!sharedManager) {
    sharedManager = new FinancialIntentManager();
  }
  return sharedManager;
}

// ---------------------------------------------------------------------------
// Validators & privacy-safe helpers
// ---------------------------------------------------------------------------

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

/**
 * Enforces opaque non-PII intent keys: either a valid UUID or a lowercase
 * ASCII slug (`a-z`, `0-9`, `_`, `-`, starting with a letter, <=64 chars)
 * containing no 8+ consecutive digits (blocks phone numbers and emails).
 */
export function isValidOpaqueIntentKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (UUID_RE.test(value)) return true;
  if (!OPAQUE_SLOT_RE.test(value)) return false;
  if (LONG_DIGITS_RE.test(value)) return false;
  return true;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return Number.isFinite(Date.parse(value));
}

function sanitizeErrorCode(code: unknown): string | undefined {
  if (typeof code !== "string") return undefined;
  return ALLOWED_ERROR_CODES.has(code) ? code : undefined;
}

function sanitizeErrorKind(kind: unknown): FeeErrorKind | undefined {
  if (typeof kind !== "string") return undefined;
  return ALLOWED_ERROR_KINDS.has(kind as FeeErrorKind)
    ? (kind as FeeErrorKind)
    : undefined;
}

function storageBucketKey(actorId: string, instituteId: string): string {
  return `${INTENT_STORAGE_PREFIX}${actorId}:${instituteId}`;
}

function slotKey(operation: FinancialOperation, intentKey: string): string {
  return `${operation}::${intentKey}`;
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
      message:
        "Intent key must be an opaque UUID or lowercase identifier without personal data.",
    };
  }
  return {
    ok: true,
    value: {
      actorId,
      instituteId,
      operation: scope.operation,
      intentKey: UUID_RE.test(scope.intentKey)
        ? scope.intentKey.toLowerCase()
        : scope.intentKey,
    },
  };
}

// ---------------------------------------------------------------------------
// Deep immutable snapshot, strict validation & SHA-256 fingerprinting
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

/**
 * Validates, deep-clones and deeply freezes a submission payload synchronously.
 * Mutating the caller's object after this returns cannot affect hashing or RPC calls.
 */
export function freezeSubmissionPayload<T>(payload: T): Readonly<T> {
  if (payload === undefined) {
    throw new TypeError("Payload must not be undefined.");
  }
  return cloneAndValidateValue(payload, new Set()) as Readonly<T>;
}

function serializeCanonical(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value);
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("Non-finite numbers cannot be fingerprinted.");
    }
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new TypeError("Unsafe integers cannot be fingerprinted.");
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
      const items: string[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) {
          throw new TypeError("Sparse arrays cannot be fingerprinted.");
        }
        const item = value[i];
        if (item === undefined) {
          throw new TypeError(
            "Array elements must not be undefined; use null explicitly.",
          );
        }
        items.push(serializeCanonical(item, seen));
      }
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

/**
 * Validates institute scope consistency and core SQL contract requirements
 * against merged migrations 000700 and 000800.
 */
export function validateFinancialPayload(
  operation: FinancialOperation,
  expectedInstituteId: string,
  payload: unknown,
): { ok: true } | { ok: false; message: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, message: "Financial payload must be a plain object." };
  }
  const rec = payload as Record<string, unknown>;
  const expected = expectedInstituteId.toLowerCase();

  // Reject any institute/tenant mismatch inside the payload.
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

  switch (operation) {
    case "execute_monthly_fee_generation": {
      if (
        typeof rec.p_period_month !== "string" ||
        !PERIOD_MONTH_RE.test(rec.p_period_month)
      ) {
        return {
          ok: false,
          message: "Monthly fee generation requires a valid YYYY-MM period.",
        };
      }
      if (
        typeof rec.p_expected_preview_hash !== "string" ||
        rec.p_expected_preview_hash.trim().length === 0
      ) {
        return {
          ok: false,
          message: "Monthly fee generation requires p_expected_preview_hash.",
        };
      }
      if (rec.p_mode !== "manual") {
        return {
          ok: false,
          message:
            "Public monthly fee generation is restricted to manual mode.",
        };
      }
      if (rec.p_confirm !== true) {
        return {
          ok: false,
          message: "Monthly fee generation requires explicit p_confirm = true.",
        };
      }
      break;
    }
    case "collect_payment": {
      if (!normalizeUuid(rec.p_student_id)) {
        return {
          ok: false,
          message: "Payment collection requires a valid p_student_id UUID.",
        };
      }
      if (!Array.isArray(rec.p_splits) || rec.p_splits.length === 0) {
        return {
          ok: false,
          message: "Payment collection requires a non-empty p_splits array.",
        };
      }
      if (
        typeof rec.p_expected_preview_hash !== "string" ||
        rec.p_expected_preview_hash.trim().length === 0
      ) {
        return {
          ok: false,
          message: "Payment collection requires p_expected_preview_hash.",
        };
      }
      if (rec.p_confirm !== true) {
        return {
          ok: false,
          message: "Payment collection requires explicit p_confirm = true.",
        };
      }
      break;
    }
    case "reverse_payment": {
      if (!normalizeUuid(rec.p_payment_id)) {
        return {
          ok: false,
          message: "Payment reversal requires a valid p_payment_id UUID.",
        };
      }
      if (
        typeof rec.p_expected_version !== "number" ||
        !Number.isSafeInteger(rec.p_expected_version) ||
        rec.p_expected_version < 1
      ) {
        return {
          ok: false,
          message: "Payment reversal requires p_expected_version >= 1.",
        };
      }
      if (rec.p_confirm !== true) {
        return {
          ok: false,
          message: "Payment reversal requires explicit p_confirm = true.",
        };
      }
      break;
    }
    case "resolve_payment_correction": {
      if (!normalizeUuid(rec.p_request_id)) {
        return {
          ok: false,
          message: "Correction decision requires a valid p_request_id UUID.",
        };
      }
      if (
        typeof rec.p_expected_version !== "number" ||
        !Number.isSafeInteger(rec.p_expected_version) ||
        rec.p_expected_version < 1
      ) {
        return {
          ok: false,
          message: "Correction decision requires p_expected_version >= 1.",
        };
      }
      if (rec.p_confirm !== true) {
        return {
          ok: false,
          message: "Correction decision requires explicit p_confirm = true.",
        };
      }
      break;
    }
    case "approve_payment_refund": {
      if (!normalizeUuid(rec.p_student_id)) {
        return {
          ok: false,
          message: "Refund approval requires a valid p_student_id UUID.",
        };
      }
      if (
        typeof rec.p_amount_paise !== "number" ||
        !Number.isSafeInteger(rec.p_amount_paise) ||
        rec.p_amount_paise <= 0
      ) {
        return {
          ok: false,
          message: "Refund approval requires positive integer p_amount_paise.",
        };
      }
      if (
        typeof rec.p_expected_preview_hash !== "string" ||
        rec.p_expected_preview_hash.trim().length === 0
      ) {
        return {
          ok: false,
          message: "Refund approval requires p_expected_preview_hash.",
        };
      }
      if (rec.p_confirm !== true) {
        return {
          ok: false,
          message: "Refund approval requires explicit p_confirm = true.",
        };
      }
      break;
    }
    default:
      break;
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Error disposition (never lets a later error erase prior uncertainty)
// ---------------------------------------------------------------------------

/**
 * Classifies a normalized RPC error for idempotency intent lifecycle safety.
 *
 * If an intent was EVER uncertain or has attempted more than once, NO error
 * (including subsequent HTTP 401/403, 40001 stale preview, 22023, 404 or
 * missing_migration) can establish that the earlier attempt failed.
 */
export function classifyIntentError(
  err: FeeError,
  context?: { everUncertain?: boolean; attemptCount?: number },
): IntentOutcomeDisposition {
  if (context?.everUncertain || (context?.attemptCount ?? 0) > 1) {
    return "uncertain";
  }
  if (err.code === "22023") {
    // Only explicit false from mapFeeDbError confirms non-idempotency validation.
    // Undefined or true fails closed to reconciliation.
    return err.idempotencyConflict === false
      ? "definitive_failure"
      : "conflict_needs_reconcile";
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
// Cross-tab coordination helper (best-effort Web Locks, fail-closed option)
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

  const lockName = `${INTENT_STORAGE_PREFIX}lock:${actorId.toLowerCase()}:${instituteId.toLowerCase()}:${operation}:${intentKey}`;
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
// Storage adapter helpers & strict envelope reconstruction
// ---------------------------------------------------------------------------

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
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
  const intentId = normalizeUuid(r.intentId);
  if (!intentId) return null;
  if (!isValidRequestKey(r.requestKey)) return null;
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
  const attemptId = r.attemptId === null ? null : normalizeUuid(r.attemptId);
  if (r.attemptId !== null && !attemptId) return null;
  if (
    typeof r.attemptCount !== "number" ||
    !Number.isSafeInteger(r.attemptCount) ||
    r.attemptCount < 0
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

  let lastErrorKind: FeeErrorKind | undefined;
  if (r.lastErrorKind !== undefined) {
    lastErrorKind = sanitizeErrorKind(r.lastErrorKind);
    if (!lastErrorKind) return null;
  }

  let lastErrorCode: string | undefined;
  if (r.lastErrorCode !== undefined) {
    lastErrorCode = sanitizeErrorCode(r.lastErrorCode);
    if (!lastErrorCode) return null;
  }

  const normalizedKey = UUID_RE.test(r.intentKey)
    ? r.intentKey.toLowerCase()
    : r.intentKey;

  const clean: FinancialIntentRecord = {
    schemaVersion: INTENT_SCHEMA_VERSION,
    actorId,
    instituteId,
    operation: r.operation,
    intentKey: normalizedKey,
    intentId,
    requestKey: r.requestKey,
    payloadHash: r.payloadHash,
    status: r.status,
    attemptId,
    attemptCount: r.attemptCount,
    everUncertain: r.everUncertain,
    sessionEpoch: r.sessionEpoch,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(lastErrorKind !== undefined ? { lastErrorKind } : {}),
    ...(lastErrorCode !== undefined ? { lastErrorCode } : {}),
  };
  return clean;
}

/**
 * Purges ALL persisted MyFeeDesk financial intent metadata across all actors
 * and institutes. Call on logout and forced auth-invalidation sign-out.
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
// FinancialIntentManager (strict CAS, reload-safe, fail-closed on storage)
// ---------------------------------------------------------------------------

export class FinancialIntentManager {
  private readonly storage: StorageLike | null;
  private readonly now: () => Date;
  private readonly memoryBuckets = new Map<
    string,
    Map<string, FinancialIntentRecord>
  >();
  private readonly corruptedBuckets = new Set<string>();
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
    this.memoryBuckets.clear();
    this.corruptedBuckets.clear();
  }

  getHealth(actorId?: string, instituteId?: string): IntentPersistenceHealth {
    let corrupted = this.corruptedBuckets.size > 0;
    if (actorId && instituteId) {
      const a = normalizeUuid(actorId);
      const i = normalizeUuid(instituteId);
      if (a && i) {
        corrupted = this.corruptedBuckets.has(storageBucketKey(a, i));
      }
    }
    const crossTab = getCrossTabCoordinationMode();
    const writeReady = this.storageUsable && !corrupted;
    return {
      persistenceMode: writeReady ? "session" : "blocked",
      storageAvailable: this.storageUsable,
      corruptedBucketDetected: corrupted,
      crossTabCoordination: crossTab,
      writeReady,
      warning: corrupted
        ? "Corrupted pending-request metadata was detected. Financial submissions are blocked until verified against backend records."
        : this.storageWarning,
    };
  }

  private markStorageFailure(message: string): void {
    this.storageUsable = false;
    this.storageWarning = message;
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
    const bucketKey = storageBucketKey(actorId, instituteId);
    if (this.corruptedBuckets.has(bucketKey)) {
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
      rawText = this.storage.getItem(bucketKey);
    } catch {
      this.markStorageFailure(
        "Session recovery storage could not be read. Financial submissions are blocked for safety.",
      );
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.storageWarning!,
      };
    }

    const bucket = new Map<string, FinancialIntentRecord>();
    if (!rawText) {
      this.memoryBuckets.set(bucketKey, bucket);
      this.storageUsable = true;
      return { ok: true, bucket };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      // Do NOT delete corrupted state to silently permit fresh writes.
      this.corruptedBuckets.add(bucketKey);
      this.storageWarning =
        "Corrupted pending-request metadata was detected. New submissions are blocked until backend records are verified.";
      return {
        ok: false,
        reason: "corrupted_pending_state",
        message: this.storageWarning,
      };
    }

    try {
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
        // Do NOT delete corrupted state to silently permit fresh writes.
        this.corruptedBuckets.add(bucketKey);
        this.storageWarning =
          "Corrupted pending-request metadata was detected. New submissions are blocked until backend records are verified.";
        return {
          ok: false,
          reason: "corrupted_pending_state",
          message: this.storageWarning,
        };
      }

      let recoveredUncertain = false;
      for (const item of (parsed as PersistedEnvelope).intents) {
        const clean = reconstructPersistedRecord(item, actorId, instituteId);
        if (!clean) {
          this.corruptedBuckets.add(bucketKey);
          this.storageWarning =
            "Corrupted pending-request entry was detected. New submissions are blocked until backend records are verified.";
          return {
            ok: false,
            reason: "corrupted_pending_state",
            message: this.storageWarning,
          };
        }
        // Any in_flight record found in storage whose attemptId is NOT live in
        // this tab's module memory came from an interrupted prior page load.
        // Recover it as uncertain so it keeps its frozen requestKey.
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
        const shouldRecover = clean.status === "in_flight" && !isLiveInTab;

        const normalized: FinancialIntentRecord = shouldRecover
          ? {
              ...clean,
              status: "uncertain",
              everUncertain: true,
            }
          : clean;

        if (shouldRecover) recoveredUncertain = true;
        bucket.set(
          slotKey(normalized.operation, normalized.intentKey),
          normalized,
        );
      }

      this.memoryBuckets.set(bucketKey, bucket);
      this.storageUsable = true;

      if (recoveredUncertain) {
        const persisted = this.persistBucket(actorId, instituteId, bucket);
        if (!persisted.ok) return persisted;
      }

      return { ok: true, bucket };
    } catch {
      this.markStorageFailure(
        "Session recovery storage could not be read. Financial submissions are blocked for safety.",
      );
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.storageWarning!,
      };
    }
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
    const bucketKey = storageBucketKey(actorId, instituteId);
    try {
      if (bucket.size === 0) {
        this.storage.removeItem(bucketKey);
      } else {
        const envelope: PersistedEnvelope = {
          schemaVersion: INTENT_SCHEMA_VERSION,
          actorId,
          instituteId,
          intents: Array.from(bucket.values()),
        };
        this.storage.setItem(bucketKey, JSON.stringify(envelope));
      }
      this.memoryBuckets.set(bucketKey, bucket);
      this.storageUsable = true;
      this.storageWarning = null;
      return { ok: true };
    } catch {
      this.markStorageFailure(
        "Session recovery storage write failed (quota or security error). Financial submissions are blocked for safety.",
      );
      return {
        ok: false,
        reason: "storage_unavailable",
        message: this.storageWarning!,
      };
    }
  }

  private checkSessionAndActor(
    actorId: string,
    capturedEpoch: number,
  ):
    | { ok: true }
    | {
        ok: false;
        reason: "stale_session" | "actor_mismatch";
        message: string;
      } {
    if (capturedEpoch !== globalSessionEpoch) {
      return {
        ok: false,
        reason: "stale_session",
        message:
          "Session changed before this financial action could proceed. Reload and verify current access.",
      };
    }
    if (globalActiveActorId !== null && globalActiveActorId !== actorId) {
      return {
        ok: false,
        reason: "actor_mismatch",
        message:
          "Authenticated account does not match the intent actor. Action blocked for safety.",
      };
    }
    return { ok: true };
  }

  /**
   * Acquires or reuses a frozen request key using a validated, deeply immutable
   * payload snapshot created synchronously BEFORE asynchronous SHA-256 hashing.
   */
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
    const actorCheck = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!actorCheck.ok) return actorCheck;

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

    const contractCheck = validateFinancialPayload(
      s.operation,
      s.instituteId,
      snapshot,
    );
    if (!contractCheck.ok) {
      return {
        ok: false,
        reason: "invalid_payload",
        message: contractCheck.message,
      };
    }

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    // Revalidate session/actor AFTER async hashing.
    const postCheck = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!postCheck.ok) return postCheck;

    const bucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const bucket = bucketRes.bucket;

    const sk = slotKey(s.operation, s.intentKey);
    const existing = bucket.get(sk);
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        return {
          ok: false,
          reason: "payload_conflict",
          message:
            "A previous request for this action has not been confirmed yet. Retry the original request or check backend records before changing details.",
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
      everUncertain: false,
      sessionEpoch: capturedEpoch,
      createdAt: ts,
      updatedAt: ts,
    };
    bucket.set(sk, record);
    const persisted = this.persistBucket(s.actorId, s.instituteId, bucket);
    if (!persisted.ok) return persisted;

    return {
      ok: true,
      reused: false,
      intent: freezeCopy(record),
      snapshot,
      health: this.getHealth(s.actorId, s.instituteId),
    };
  }

  /**
   * Transitions a prepared/uncertain intent to `in_flight` and returns an
   * immutable AttemptToken + frozen payload snapshot. Every completion callback
   * MUST present this exact token.
   */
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
    const actorCheck = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!actorCheck.ok) return actorCheck;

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

    const contractCheck = validateFinancialPayload(
      s.operation,
      s.instituteId,
      snapshot,
    );
    if (!contractCheck.ok) {
      return {
        ok: false,
        reason: "invalid_payload",
        message: contractCheck.message,
      };
    }

    const payloadHash = await fingerprintPayload(s.operation, snapshot);

    // Revalidate session/actor AFTER async hashing.
    const postCheck = this.checkSessionAndActor(s.actorId, capturedEpoch);
    if (!postCheck.ok) return postCheck;

    const bucketRes = this.readFreshBucket(s.actorId, s.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const bucket = bucketRes.bucket;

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
    if (token.sessionEpoch !== globalSessionEpoch) {
      return {
        ok: false,
        reason: "stale_session",
        message: "Callback ignored because the session changed or ended.",
      };
    }
    if (globalActiveActorId !== null && globalActiveActorId !== token.actorId) {
      return {
        ok: false,
        reason: "stale_session",
        message: "Callback ignored because the active account changed.",
      };
    }

    const bucketRes = this.readFreshBucket(token.actorId, token.instituteId);
    if (!bucketRes.ok) return bucketRes;
    const sk = slotKey(token.operation, token.intentKey);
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

  /**
   * Transitions the matching in-flight attempt to `uncertain` and permanently
   * marks `everUncertain = true` on this intent so later errors cannot erase it.
   */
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

    const safeKind = sanitizeErrorKind(error?.kind);
    const safeCode = sanitizeErrorCode(error?.code);
    const updated: FinancialIntentRecord = {
      ...check.existing,
      status: "uncertain",
      everUncertain: true,
      updatedAt: this.now().toISOString(),
      ...(safeKind !== undefined ? { lastErrorKind: safeKind } : {}),
      ...(safeCode !== undefined ? { lastErrorCode: safeCode } : {}),
    };
    check.bucket.set(check.sk, updated);
    const persisted = this.persistBucket(
      token.actorId,
      token.instituteId,
      check.bucket,
    );
    if (!persisted.ok) return persisted;
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    return { ok: true, intent: freezeCopy(updated) };
  }

  /**
   * Clears the matching in-flight attempt ONLY after a confirmed server commit
   * (including idempotent `{ replayed: true }` confirmation).
   */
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
    check.bucket.delete(check.sk);
    const persisted = this.persistBucket(
      token.actorId,
      token.instituteId,
      check.bucket,
    );
    if (!persisted.ok) return persisted;
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    return { ok: true, intent: null };
  }

  /**
   * Clears an attempt ONLY when it was the FIRST attempt, was NEVER previously
   * uncertain, AND the server error is definitively non-committing. Otherwise
   * preserves the frozen requestKey as `uncertain`.
   */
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

    if (disposition !== "definitive_failure") {
      const safeKind = sanitizeErrorKind(err.kind);
      const safeCode = sanitizeErrorCode(err.code);
      const preserved: FinancialIntentRecord = {
        ...check.existing,
        status: "uncertain",
        everUncertain: true,
        updatedAt: this.now().toISOString(),
        ...(safeKind !== undefined ? { lastErrorKind: safeKind } : {}),
        ...(safeCode !== undefined ? { lastErrorCode: safeCode } : {}),
      };
      check.bucket.set(check.sk, preserved);
      const persisted = this.persistBucket(
        token.actorId,
        token.instituteId,
        check.bucket,
      );
      if (!persisted.ok) return persisted;
      liveInFlightAttempts.delete(
        liveAttemptKey(
          token.actorId,
          token.instituteId,
          token.operation,
          token.intentKey,
          token.attemptId,
        ),
      );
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
    if (!persisted.ok) return persisted;
    liveInFlightAttempts.delete(
      liveAttemptKey(
        token.actorId,
        token.instituteId,
        token.operation,
        token.intentKey,
        token.attemptId,
      ),
    );
    return { ok: true, intent: null };
  }

  get(scope: FinancialIntentScope): Readonly<FinancialIntentRecord> | null {
    const normalized = normalizeScope(scope);
    if (!normalized.ok) return null;
    const bucketRes = this.readFreshBucket(
      normalized.value.actorId,
      normalized.value.instituteId,
    );
    if (!bucketRes.ok) return null;
    const existing = bucketRes.bucket.get(
      slotKey(normalized.value.operation, normalized.value.intentKey),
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
    const bucketRes = this.readFreshBucket(a, i);
    if (!bucketRes.ok) return [];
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

  clearScope(actorId: string, instituteId: string): void {
    const a = normalizeUuid(actorId);
    const i = normalizeUuid(instituteId);
    if (!a || !i) return;
    const bucketKey = storageBucketKey(a, i);
    this.memoryBuckets.delete(bucketKey);
    this.corruptedBuckets.delete(bucketKey);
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

  clearAll(): void {
    this.resetMemoryOnly();
    clearAllPersistedFinancialIntents(this.storage);
  }
}
