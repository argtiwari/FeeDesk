import {
  billingSource,
  buildBillingPayload,
  type BillingPayload,
  type BillingSource,
} from "./billing-form";
import type { BillingSettings } from "./fees-api";
import { isValidTimestamp } from "./money";

export const billingOperation = "upsert_billing_settings";

export type BillingSession = Readonly<{
  actorId: string;
  instituteId: string;
  epoch: number;
  operation: typeof billingOperation;
  role: "admin" | "accountant";
  activeTerm: boolean;
}>;

// Mock only. A future reviewed lifecycle must own key injection, persistence
// and reconciliation. Never hand this boundary a Supabase client.
type MockBoundary = {
  current: () => BillingSession | null;
  executeMock: (
    scope: BillingSession,
    payload: Readonly<BillingPayload>,
  ) => Promise<unknown>;
  refresh: (scope: BillingSession) => Promise<BillingSettings | null>;
};

export type BillingResult =
  | { kind: "blocked" }
  | { kind: "uncertain" }
  | { kind: "rejected"; reason: "access" | "stale" | "validation" }
  | {
      kind: "confirmed";
      replayed: boolean;
      version: number;
      refresh: "current" | "newer" | "unavailable";
    };

const keys = [
  "p_institute_id",
  "p_expected_version",
  "p_generation_mode",
  "p_billing_cycle",
  "p_first_month_mode",
  "p_free_last_n_days",
  "p_due_day",
  "p_advance_discount_min_months",
  "p_advance_discount_bps",
] as const satisfies readonly (keyof BillingPayload)[];

// Accept plain JSON fields only. The mock transport projects status/data/error
// without the client's other HTTP metadata. Unexpected evidence fails closed.
function record(
  value: unknown,
  fields?: readonly string[],
): value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return false;
  const names = Reflect.ownKeys(value);
  return (
    (!fields || names.length === fields.length) &&
    names.every((name) => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return (
        typeof name === "string" &&
        (!fields || fields.includes(name)) &&
        d?.enumerable &&
        "value" in d
      );
    })
  );
}

function snapshot(source: BillingSource, input: BillingPayload) {
  if (!record(input, keys)) return null;
  const p = Object.freeze({ ...input });
  if (
    p.p_institute_id !== source.institute ||
    p.p_expected_version !== source.version ||
    p.p_generation_mode !== source.generation ||
    source.version === Number.MAX_SAFE_INTEGER
  )
    return null;
  const candidate = billingSource(source.institute, {
    institute_id: p.p_institute_id,
    version: source.version ?? 1,
    generation_mode: p.p_generation_mode,
    billing_cycle: p.p_billing_cycle,
    first_month_mode: p.p_first_month_mode,
    free_last_n_days: p.p_free_last_n_days,
    due_day: p.p_due_day,
    advance_discount_min_months: p.p_advance_discount_min_months,
    advance_discount_bps: p.p_advance_discount_bps,
  });
  if (!candidate) return null;
  const mapped = buildBillingPayload(source, candidate.original);
  return mapped.ok && keys.every((k) => mapped.payload[k] === p[k])
    ? Object.freeze(mapped.payload)
    : null;
}

function matches(row: Record<string, unknown>, p: BillingPayload) {
  return (
    row.institute_id === p.p_institute_id &&
    row.version === (p.p_expected_version ?? 0) + 1 &&
    row.generation_mode === p.p_generation_mode &&
    row.billing_cycle === p.p_billing_cycle &&
    row.first_month_mode === p.p_first_month_mode &&
    row.free_last_n_days === p.p_free_last_n_days &&
    row.due_day === p.p_due_day &&
    row.advance_discount_min_months === p.p_advance_discount_min_months &&
    row.advance_discount_bps === p.p_advance_discount_bps
  );
}

function evidence(
  response: unknown,
  p: BillingPayload,
  actor: string,
): BillingResult {
  if (!record(response, ["status", "data", "error"]))
    return { kind: "uncertain" };
  const { status, data, error } = response;
  if (
    status === 200 &&
    error === null &&
    record(data, ["settings", "replayed"]) &&
    typeof data.replayed === "boolean" &&
    record(data.settings, [
      "institute_id",
      "generation_mode",
      "billing_cycle",
      "first_month_mode",
      "free_last_n_days",
      "due_day",
      "advance_discount_min_months",
      "advance_discount_bps",
      "version",
      "updated_by",
      "created_at",
      "updated_at",
    ])
  ) {
    const row = data.settings;
    if (
      matches(row, p) &&
      row.updated_by === actor &&
      isValidTimestamp(row.created_at) &&
      isValidTimestamp(row.updated_at) &&
      Date.parse(row.created_at) <= Date.parse(row.updated_at)
    ) {
      return {
        kind: "confirmed",
        replayed: data.replayed,
        version: (p.p_expected_version ?? 0) + 1,
        refresh: "unavailable",
      };
    }
  }
  // Only coherent, explicit first-attempt denials. A bare 22023 may
  // represent conflicting idempotency evidence. Never auto-retry it.
  if (
    data === null &&
    record(error, ["message", "code"]) &&
    typeof error.message === "string" &&
    error.message.trim()
  ) {
    if (status === 403 && error.code === "42501")
      return { kind: "rejected", reason: "access" };
    if ((status === 400 || status === 409) && error.code === "40001")
      return { kind: "rejected", reason: "stale" };
    if (status === 400 && (error.code === "23514" || error.code === "23502"))
      return { kind: "rejected", reason: "validation" };
  }
  return { kind: "uncertain" };
}

// One verified editor session. Only an explicit input rejection permits
// another edit here. No automatic retries, cross-session recovery or storage.
export function createBillingAdapter(
  source: BillingSource,
  session: BillingSession,
  mock: MockBoundary,
) {
  const scope = Object.freeze({ ...session });
  const authorized = () => {
    let live;
    try {
      live = mock.current();
    } catch {
      return false;
    }
    return (
      scope.operation === billingOperation &&
      scope.instituteId === source.institute &&
      scope.role === "admin" &&
      scope.activeTerm === true &&
      Number.isSafeInteger(scope.epoch) &&
      scope.epoch >= 0 &&
      typeof scope.actorId === "string" &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(scope.actorId) &&
      live?.actorId === scope.actorId &&
      live.epoch === scope.epoch &&
      live.operation === scope.operation &&
      live.instituteId === scope.instituteId &&
      live.role === "admin" &&
      live.activeTerm === true
    );
  };
  let blocked = false;
  return async (input: BillingPayload): Promise<BillingResult> => {
    if (blocked) return { kind: "blocked" };
    blocked = true;
    let sent = false;
    try {
      const payload = snapshot(source, input);
      if (!payload || !authorized()) return { kind: "blocked" };
      sent = true;
      const response = await mock.executeMock(scope, payload);
      const result = evidence(response, payload, scope.actorId);
      if (result.kind === "uncertain") return result;
      if (!authorized()) return { kind: "blocked" };
      if (result.kind !== "confirmed") {
        if (result.kind === "rejected" && result.reason === "validation")
          blocked = false;
        return result;
      }
      try {
        const row = await mock.refresh(scope);
        if (row && record(row) && billingSource(scope.instituteId, row)) {
          if (row.version > result.version) result.refresh = "newer";
          else if (matches(row, payload)) result.refresh = "current";
        }
      } catch {
        // A failed read cannot undo the confirmed write.
      }
      return authorized() ? result : { kind: "blocked" };
    } catch {
      return { kind: sent ? "uncertain" : "blocked" };
    }
  };
}
