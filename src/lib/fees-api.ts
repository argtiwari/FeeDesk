import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isValidCalendarDate,
  isValidTimestamp,
  parsePaiseValue,
  parsePgBigInt,
} from "./money";

// Build-time feature flag. Must stay OFF by default in production until staging
// verifies migration 20261229000700 and owner approves activation.
export const feesEnabled = process.env.NEXT_PUBLIC_FEES_ENABLED === "true";

// ---------------------------------------------------------------------------
// Error normalization
// ---------------------------------------------------------------------------

export type FeeErrorKind =
  | "missing_migration"
  | "auth_invalid"
  | "permission_denied"
  | "stale_preview"
  | "conflict"
  | "validation"
  | "not_found"
  | "malformed_response"
  | "tenant_mismatch"
  | "network"
  | "unknown";

export type FeeError = {
  kind: FeeErrorKind;
  message: string;
  code?: string;
  httpStatus?: number;
  idempotencyConflict?: boolean;
  authConflict?: boolean;
};

type PgLikeError = {
  code?: unknown;
  message?: unknown;
  status?: unknown;
};

type RpcResponse = {
  data: unknown;
  error: unknown;
  status?: number;
};

export function mapFeeDbError(err: unknown, httpStatus?: number): FeeError {
  const e = (err && typeof err === "object" ? err : {}) as PgLikeError;
  const code = typeof e.code === "string" ? e.code : undefined;
  const status =
    typeof httpStatus === "number" &&
    Number.isFinite(httpStatus) &&
    httpStatus > 0
      ? httpStatus
      : typeof e.status === "number" &&
          Number.isFinite(e.status) &&
          e.status > 0
        ? e.status
        : undefined;
  const raw = typeof e.message === "string" ? e.message : "";
  const lower = raw.toLowerCase();
  const statusField = status !== undefined ? { httpStatus: status } : {};

  // Plain HTTP 401/403 from PostgREST/gateway MUST fail closed even when
  // PostgrestError omits `code` and `status` or the response body is empty.
  if (
    status === 401 ||
    (status === undefined &&
      (code === "PGRST301" ||
        code === "PGRST303" ||
        lower.includes("jwt expired") ||
        lower.includes("invalid jwt")))
  ) {
    return {
      kind: "auth_invalid",
      code,
      ...statusField,
      message:
        "Your session could not be verified. Re-verify access or sign in again.",
    };
  }

  if (status === 403 || (status === undefined && code === "42501")) {
    return {
      kind: "permission_denied",
      code,
      ...statusField,
      message:
        "You don’t have access to this institute’s fee configuration. Re-verify your membership or sign in again.",
    };
  }

  // Ambiguous gateway / server / timeout / rate-limit statuses MUST stay
  // conservative regardless of misleading response bodies or error codes.
  // Preserve `authConflict` when an auth/permission code accompanies a
  // temporary gateway status so read callers withhold config without
  // classifying it as a destructive logout trigger.
  if (
    status !== undefined &&
    (status >= 500 || status === 408 || status === 429)
  ) {
    const authConflict =
      code === "42501" ||
      code === "PGRST301" ||
      code === "PGRST303" ||
      lower.includes("jwt expired") ||
      lower.includes("invalid jwt");
    return {
      kind: status === 408 || status >= 502 ? "network" : "unknown",
      code,
      ...statusField,
      ...(authConflict ? { authConflict: true } : {}),
      message:
        status === 408 || status >= 502
          ? "Temporary gateway or timeout issue. Please verify status before retrying."
          : "Unable to load fee data right now. Please try again.",
    };
  }

  // Handle coded JWT / permission errors when HTTP status is 400 or similar.
  if (
    code === "PGRST301" ||
    code === "PGRST303" ||
    lower.includes("jwt expired") ||
    lower.includes("invalid jwt")
  ) {
    return {
      kind: "auth_invalid",
      code,
      ...statusField,
      message:
        "Your session could not be verified. Re-verify access or sign in again.",
    };
  }

  if (code === "42501") {
    return {
      kind: "permission_denied",
      code,
      ...statusField,
      message:
        "You don’t have access to this institute’s fee configuration. Re-verify your membership or sign in again.",
    };
  }

  if (
    code === "42P01" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST205" ||
    lower.includes("could not find the function") ||
    lower.includes("could not find the table") ||
    lower.includes("does not exist")
  ) {
    return {
      kind: "missing_migration",
      code,
      ...statusField,
      message:
        "Fee configuration isn’t available on this environment yet. Contact your administrator.",
    };
  }

  if (code === "40001") {
    return {
      kind: "stale_preview",
      code,
      ...statusField,
      message:
        "Fee data changed while loading. Please refresh and review the latest values.",
    };
  }

  if (code === "55P03" || code === "40P01") {
    return {
      kind: "conflict",
      code,
      ...statusField,
      message:
        "Another update is in progress. Please wait a moment and try again.",
    };
  }

  if (code === "23505" || code === "23514" || code === "22023") {
    const isIdempotencyConflict =
      code === "22023" &&
      (lower.includes("idempotency") ||
        lower.includes("conflicting payload") ||
        lower.includes("request key reused") ||
        lower.includes("reused"));
    const isAmbiguous22023 =
      code === "22023" &&
      !isIdempotencyConflict &&
      (lower.trim().length === 0 || (status !== undefined && status !== 400));
    return {
      kind: "validation",
      code,
      ...statusField,
      ...(code === "22023" && !isAmbiguous22023
        ? { idempotencyConflict: isIdempotencyConflict }
        : {}),
      message: isIdempotencyConflict
        ? "This request key was already used with different details. Check recent records before trying again."
        : "The server rejected this request due to invalid or conflicting parameters.",
    };
  }

  if (code === "P0002" || status === 404) {
    return {
      kind: "not_found",
      code,
      ...statusField,
      message: "The requested fee record could not be found.",
    };
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed") ||
    lower.includes("aborted")
  ) {
    return {
      kind: "network",
      code,
      ...statusField,
      message: "Network issue while contacting the server. Please try again.",
    };
  }

  return {
    kind: "unknown",
    code,
    ...statusField,
    message: "Unable to load fee data right now. Please try again.",
  };
}

// Re-export hardened financial request-key lifecycle from ./request-keys.
export {
  FINANCIAL_OPERATIONS,
  FinancialIntentManager,
  INTENT_STORAGE_PREFIX,
  activateFinancialSession,
  canonicalizePayload,
  classifyIntentError,
  createOpaqueIntentKey,
  createRequestKey,
  fingerprintPayload,
  freezeSubmissionPayload,
  getCrossTabCoordinationMode,
  getFinancialSessionState,
  getSharedFinancialIntentManager,
  invalidateFinancialSession,
  isValidCanonicalTimestamp,
  isValidGeneratedKey,
  isValidOpaqueIntentKey,
  isValidRequestKey,
  runWithCrossTabLock,
  suspendFinancialSession,
  validateGenericRpcBoundary,
  type AcquireIntentResult,
  type AttemptToken,
  type AuthLifecycleState,
  type BeginAttemptResult,
  type FinancialIntentRecord,
  type FinancialIntentScope,
  type FinancialOperation,
  type IntentOutcomeDisposition,
  type IntentPersistenceHealth,
  type IntentStatus,
  type StorageLike,
  type TransitionResult,
} from "./request-keys";

// ---------------------------------------------------------------------------
// Strict runtime contracts (verified against 000200, 000400 plan_usage & 000700 get_fee_configuration)
// ---------------------------------------------------------------------------

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlanCode = "free" | "starter" | "growth";
export type BillingInterval = "free" | "monthly" | "yearly";
export type SubscriptionStatus =
  "active" | "expired" | "scheduled" | "suspended";

export type PlanUsage = {
  plan: PlanCode;
  interval: BillingInterval;
  expires: string | null;
  status: SubscriptionStatus;
  students: number;
  admins: number;
  accountants: number;
  student_limit: number;
  admin_limit: number;
  accountant_limit: number;
};

export type FeeCategoryFrequency = "monthly" | "one_time" | "occasional";
export type FeeCategoryStatus = "active" | "archived";

export type FeeCategory = {
  institute_id: string;
  code: string;
  name: string;
  frequency: FeeCategoryFrequency;
  is_custom: boolean;
  status: FeeCategoryStatus;
  archived_at: string | null;
};

export type GenerationMode = "manual" | "automatic";
export type BillingCycle = "calendar_month" | "anniversary";
export type FirstMonthMode = "full" | "pro_rata" | "next_month";

export type BillingSettings = {
  institute_id: string;
  generation_mode: GenerationMode;
  billing_cycle: BillingCycle;
  first_month_mode: FirstMonthMode;
  free_last_n_days: number;
  due_day: number;
  advance_discount_min_months: number;
  advance_discount_bps: number;
  version: number;
};

export type LateFeeMode = "fixed" | "daily";

export type LateFeePolicy = {
  institute_id: string;
  id: string;
  policy_version: number;
  enabled: boolean;
  due_day: number;
  grace_days: number;
  mode: LateFeeMode;
  amount_paise: number;
  max_cap_paise: number;
  apply_on_partial_balance: boolean;
  effective_from: string;
};

export type FeeRuleScope = "class" | "batch" | "student";
export type FeeRuleStatus = "active" | "retired";

export type FeeRule = {
  institute_id: string;
  id: string;
  category_code: string;
  scope: FeeRuleScope;
  class_id: string | null;
  batch_id: string | null;
  student_id: string | null;
  amount_paise: number;
  effective_from: string;
  note: string | null;
  status: FeeRuleStatus;
  retired_on: string | null;
  version: number;
};

export type FeeConfiguration = {
  categories: FeeCategory[];
  billing_settings: BillingSettings | null;
  late_fee_policy: LateFeePolicy | null;
  active_rules: FeeRule[];
};

export type ValidationResult<T> =
  { ok: true; data: T } | { ok: false; error: FeeError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return typeof value === "string" && allowed.includes(value as T)
    ? (value as T)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string") return value;
  return undefined;
}

function asNullableTimestamp(value: unknown): string | null | undefined {
  if (value === null) return null;
  return isValidTimestamp(value) ? value : undefined;
}

function asIsoDate(value: unknown): string | null {
  return isValidCalendarDate(value) ? value : null;
}

function asUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

function malformed(message: string): { ok: false; error: FeeError } {
  return { ok: false, error: { kind: "malformed_response", message } };
}

function tenantMismatch(): { ok: false; error: FeeError } {
  return {
    ok: false,
    error: {
      kind: "tenant_mismatch",
      message:
        "Response didn’t match the selected institute and was discarded for safety.",
    },
  };
}

export function validatePlanUsage(raw: unknown): ValidationResult<PlanUsage> {
  if (raw === null) {
    return {
      ok: false,
      error: {
        kind: "permission_denied",
        message:
          "Subscription access couldn’t be verified for the selected institute. Re-verify your membership or sign in again.",
      },
    };
  }
  if (!isRecord(raw)) {
    return malformed("Received an unexpected subscription usage response.");
  }
  const plan = asEnum(raw.plan, ["free", "starter", "growth"] as const);
  const interval = asEnum(raw.interval, ["free", "monthly", "yearly"] as const);
  const status = asEnum(raw.status, [
    "active",
    "expired",
    "scheduled",
    "suspended",
  ] as const);
  const expires = asNullableTimestamp(raw.expires);
  const students = parsePgBigInt(raw.students, { min: 0 });
  const admins = parsePgBigInt(raw.admins, { min: 0 });
  const accountants = parsePgBigInt(raw.accountants, { min: 0 });
  const student_limit = parsePgBigInt(raw.student_limit, { min: 0 });
  const admin_limit = parsePgBigInt(raw.admin_limit, { min: 0 });
  const accountant_limit = parsePgBigInt(raw.accountant_limit, { min: 0 });

  if (
    !plan ||
    !interval ||
    !status ||
    expires === undefined ||
    students === null ||
    admins === null ||
    accountants === null ||
    student_limit === null ||
    admin_limit === null ||
    accountant_limit === null
  ) {
    return malformed("Subscription usage response failed validation.");
  }

  // Cross-field consistency matching public.institute_subscriptions consistent_term (000200).
  const freeConsistent =
    plan === "free" &&
    interval === "free" &&
    expires === null &&
    status !== "expired";
  const paidConsistent =
    plan !== "free" &&
    (interval === "monthly" || interval === "yearly") &&
    expires !== null;

  if (!freeConsistent && !paidConsistent) {
    return malformed(
      "Subscription usage response contains inconsistent plan terms.",
    );
  }

  return {
    ok: true,
    data: {
      plan,
      interval,
      expires,
      status,
      students,
      admins,
      accountants,
      student_limit,
      admin_limit,
      accountant_limit,
    },
  };
}

export function validateFeeConfiguration(
  raw: unknown,
  expectedInstituteId: string,
): ValidationResult<FeeConfiguration> {
  if (raw === null) {
    return {
      ok: false,
      error: {
        kind: "permission_denied",
        message:
          "Fee configuration isn’t available for the selected institute. Re-verify your membership or sign in again.",
      },
    };
  }
  if (!isRecord(raw)) {
    return malformed("Received an unexpected fee configuration response.");
  }
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.active_rules)) {
    return malformed("Fee configuration is missing required lists.");
  }

  const expected = expectedInstituteId.toLowerCase();

  // Categories
  const categories: FeeCategory[] = [];
  for (const item of raw.categories) {
    if (!isRecord(item)) return malformed("Invalid fee category entry.");
    const institute_id = asUuid(item.institute_id);
    if (!institute_id) return malformed("Fee category missing institute ID.");
    if (institute_id.toLowerCase() !== expected) return tenantMismatch();

    const code = asString(item.code);
    const name = asString(item.name);
    const frequency = asEnum(item.frequency, [
      "monthly",
      "one_time",
      "occasional",
    ] as const);
    const status = asEnum(item.status, ["active", "archived"] as const);
    const archived_at = asNullableTimestamp(item.archived_at);
    const archiveConsistent =
      status !== null &&
      archived_at !== undefined &&
      (status === "archived") === (archived_at !== null);

    if (
      !code ||
      !name ||
      !frequency ||
      typeof item.is_custom !== "boolean" ||
      !status ||
      archived_at === undefined ||
      !archiveConsistent
    ) {
      return malformed("Fee category record failed validation.");
    }
    categories.push({
      institute_id,
      code,
      name,
      frequency,
      is_custom: item.is_custom,
      status,
      archived_at,
    });
  }

  // Billing settings (nullable)
  let billing_settings: BillingSettings | null = null;
  if (raw.billing_settings !== null) {
    if (!isRecord(raw.billing_settings)) {
      return malformed("Invalid billing settings object.");
    }
    const bs = raw.billing_settings;
    const institute_id = asUuid(bs.institute_id);
    if (!institute_id) {
      return malformed("Billing settings missing institute ID.");
    }
    if (institute_id.toLowerCase() !== expected) return tenantMismatch();

    const generation_mode = asEnum(bs.generation_mode, [
      "manual",
      "automatic",
    ] as const);
    const billing_cycle = asEnum(bs.billing_cycle, [
      "calendar_month",
      "anniversary",
    ] as const);
    const first_month_mode = asEnum(bs.first_month_mode, [
      "full",
      "pro_rata",
      "next_month",
    ] as const);
    const free_last_n_days = parsePgBigInt(bs.free_last_n_days, {
      min: 0,
      max: 28,
    });
    const due_day = parsePgBigInt(bs.due_day, { min: 1, max: 28 });
    const advance_discount_min_months = parsePgBigInt(
      bs.advance_discount_min_months,
      { min: 0, max: 24 },
    );
    const advance_discount_bps = parsePgBigInt(bs.advance_discount_bps, {
      min: 0,
      max: 10000,
    });
    const version = parsePgBigInt(bs.version, { min: 1 });

    if (
      !generation_mode ||
      !billing_cycle ||
      !first_month_mode ||
      free_last_n_days === null ||
      due_day === null ||
      advance_discount_min_months === null ||
      advance_discount_bps === null ||
      version === null
    ) {
      return malformed("Billing settings record failed validation.");
    }

    billing_settings = {
      institute_id,
      generation_mode,
      billing_cycle,
      first_month_mode,
      free_last_n_days,
      due_day,
      advance_discount_min_months,
      advance_discount_bps,
      version,
    };
  }

  // Late-fee policy (nullable)
  let late_fee_policy: LateFeePolicy | null = null;
  if (raw.late_fee_policy !== null) {
    if (!isRecord(raw.late_fee_policy)) {
      return malformed("Invalid late-fee policy object.");
    }
    const lp = raw.late_fee_policy;
    const institute_id = asUuid(lp.institute_id);
    if (!institute_id) {
      return malformed("Late-fee policy missing institute ID.");
    }
    if (institute_id.toLowerCase() !== expected) return tenantMismatch();

    const id = asUuid(lp.id);
    const policy_version = parsePgBigInt(lp.policy_version, { min: 1 });
    const due_day = parsePgBigInt(lp.due_day, { min: 1, max: 28 });
    const grace_days = parsePgBigInt(lp.grace_days, { min: 0, max: 60 });
    const mode = asEnum(lp.mode, ["fixed", "daily"] as const);
    const amount_paise = parsePaiseValue(lp.amount_paise);
    const max_cap_paise = parsePaiseValue(lp.max_cap_paise);
    const effective_from = asIsoDate(lp.effective_from);

    if (
      !id ||
      policy_version === null ||
      typeof lp.enabled !== "boolean" ||
      due_day === null ||
      grace_days === null ||
      !mode ||
      amount_paise === null ||
      max_cap_paise === null ||
      typeof lp.apply_on_partial_balance !== "boolean" ||
      !effective_from
    ) {
      return malformed("Late-fee policy record failed validation.");
    }

    late_fee_policy = {
      institute_id,
      id,
      policy_version,
      enabled: lp.enabled,
      due_day,
      grace_days,
      mode,
      amount_paise,
      max_cap_paise,
      apply_on_partial_balance: lp.apply_on_partial_balance,
      effective_from,
    };
  }

  // Active fee rules
  const active_rules: FeeRule[] = [];
  for (const item of raw.active_rules) {
    if (!isRecord(item)) return malformed("Invalid fee rule entry.");
    const institute_id = asUuid(item.institute_id);
    if (!institute_id) return malformed("Fee rule missing institute ID.");
    if (institute_id.toLowerCase() !== expected) return tenantMismatch();

    const id = asUuid(item.id);
    const category_code = asString(item.category_code);
    const scope = asEnum(item.scope, ["class", "batch", "student"] as const);
    const class_id =
      item.class_id === null ? null : (asUuid(item.class_id) ?? undefined);
    const batch_id =
      item.batch_id === null ? null : (asUuid(item.batch_id) ?? undefined);
    const student_id =
      item.student_id === null ? null : (asUuid(item.student_id) ?? undefined);
    const amount_paise = parsePaiseValue(item.amount_paise);
    const effective_from = asIsoDate(item.effective_from);
    const note = asNullableString(item.note);
    const status = asEnum(item.status, ["active", "retired"] as const);
    const retired_on =
      item.retired_on === null
        ? null
        : (asIsoDate(item.retired_on) ?? undefined);
    const version = parsePgBigInt(item.version, { min: 1 });

    const scopeMatchesTarget =
      (scope === "class" &&
        class_id !== null &&
        batch_id === null &&
        student_id === null) ||
      (scope === "batch" &&
        batch_id !== null &&
        class_id === null &&
        student_id === null) ||
      (scope === "student" &&
        student_id !== null &&
        class_id === null &&
        batch_id === null);

    // Match 000700 public.fee_rules CHECK: (status = 'retired') = (retired_on is not null)
    // and retired_on >= effective_from.
    const retirementConsistent =
      status !== null &&
      retired_on !== undefined &&
      effective_from !== null &&
      (status === "retired") === (retired_on !== null) &&
      (retired_on === null || retired_on >= effective_from);

    if (
      !id ||
      !category_code ||
      !scope ||
      class_id === undefined ||
      batch_id === undefined ||
      student_id === undefined ||
      !scopeMatchesTarget ||
      amount_paise === null ||
      !effective_from ||
      note === undefined ||
      !status ||
      retired_on === undefined ||
      !retirementConsistent ||
      version === null
    ) {
      return malformed("Fee rule record failed validation.");
    }

    active_rules.push({
      institute_id,
      id,
      category_code,
      scope,
      class_id,
      batch_id,
      student_id,
      amount_paise,
      effective_from,
      note,
      status,
      retired_on,
      version,
    });
  }

  return {
    ok: true,
    data: {
      categories,
      billing_settings,
      late_fee_policy,
      active_rules,
    },
  };
}

// ---------------------------------------------------------------------------
// Read-only RPC fetchers (zero mutations in Phase 06C.1A / Step A2)
// ---------------------------------------------------------------------------

/**
 * Shared financial RPC adapter preserving the top-level PostgREST HTTP `status`
 * so plain HTTP 401/403 responses without database error codes always fail closed.
 */
export async function callFeeRpc(
  db: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ data: unknown; error: FeeError | null }> {
  try {
    const res = (await db.rpc(fn, args).abortSignal(signal)) as RpcResponse;
    const httpStatus =
      typeof res?.status === "number" &&
      Number.isFinite(res.status) &&
      res.status > 0
        ? res.status
        : undefined;
    if (
      res?.error ||
      httpStatus === 401 ||
      httpStatus === 403 ||
      (httpStatus !== undefined && httpStatus >= 400)
    ) {
      return {
        data: null,
        error: mapFeeDbError(res?.error ?? {}, httpStatus),
      };
    }
    return { data: res?.data ?? null, error: null };
  } catch (err) {
    return { data: null, error: mapFeeDbError(err) };
  }
}

export async function fetchPlanUsage(
  db: SupabaseClient,
  instituteId: string,
  signal: AbortSignal,
): Promise<ValidationResult<PlanUsage>> {
  const { data, error } = await callFeeRpc(
    db,
    "plan_usage",
    { tenant: instituteId },
    signal,
  );
  if (error) return { ok: false, error };
  return validatePlanUsage(data);
}

export async function fetchFeeConfiguration(
  db: SupabaseClient,
  instituteId: string,
  signal: AbortSignal,
): Promise<ValidationResult<FeeConfiguration>> {
  const { data, error } = await callFeeRpc(
    db,
    "get_fee_configuration",
    { p_institute_id: instituteId },
    signal,
  );
  if (error) return { ok: false, error };
  return validateFeeConfiguration(data, instituteId);
}

export type FeesFoundationData = {
  usage: PlanUsage | null;
  usageError: FeeError | null;
  config: FeeConfiguration;
};

/**
 * Loads read-only fee configuration and subscription usage in parallel.
 * Inspects BOTH results before selecting the returned error, prioritizing:
 *   1. auth_invalid (HTTP 401 / PGRST301 / PGRST303 / JWT expired)
 *   2. permission_denied (HTTP 403 / 42501 / ambiguous null response)
 *   3. authConflict (temporary 5xx/408/429 paired with auth/permission code;
 *      withholds config without triggering destructive logout)
 *   4. configRes error (other failures)
 * Preserves permitted expired-subscription read-only access on HTTP 200.
 */
export async function fetchFeesFoundation(
  db: SupabaseClient,
  instituteId: string,
  signal: AbortSignal,
): Promise<ValidationResult<FeesFoundationData>> {
  const [configRes, usageRes] = await Promise.all([
    fetchFeeConfiguration(db, instituteId, signal),
    fetchPlanUsage(db, instituteId, signal),
  ]);

  const errors = [
    ...(!configRes.ok ? [configRes.error] : []),
    ...(!usageRes.ok ? [usageRes.error] : []),
  ];

  const authErr = errors.find((e) => e.kind === "auth_invalid");
  if (authErr) return { ok: false, error: authErr };

  const permErr = errors.find((e) => e.kind === "permission_denied");
  if (permErr) return { ok: false, error: permErr };

  const conflictErr = errors.find((e) => e.authConflict);
  if (conflictErr) return { ok: false, error: conflictErr };

  if (!configRes.ok) {
    return { ok: false, error: configRes.error };
  }

  return {
    ok: true,
    data: {
      usage: usageRes.ok ? usageRes.data : null,
      usageError: usageRes.ok ? null : usageRes.error,
      config: configRes.data,
    },
  };
}
