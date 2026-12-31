import type { BillingSettings } from "./fees-api";
import { formatBpsToPercent } from "./money";

export const cycles = {
  calendar_month: "Calendar month",
  anniversary: "Admission anniversary",
};
export const firstMonths = {
  pro_rata: "Charge for remaining days",
  full: "Charge the full month",
  next_month: "Start next month",
};

export type BillingDraft = {
  cycle: string;
  first: string;
  freeDays: string;
  dueDay: string;
  months: string;
  percent: string;
};

export type BillingSource = Readonly<{
  institute: string;
  version: number | null;
  generation: BillingSettings["generation_mode"];
  original: Readonly<BillingDraft>;
}>;

export type BillingPayload = {
  p_institute_id: string;
  p_expected_version: number | null;
  p_generation_mode: BillingSettings["generation_mode"];
  p_billing_cycle: BillingSettings["billing_cycle"];
  p_first_month_mode: BillingSettings["first_month_mode"];
  p_free_last_n_days: number;
  p_due_day: number;
  p_advance_discount_min_months: number;
  p_advance_discount_bps: number;
};

function integer(text: string, min: number, max: number) {
  if (typeof text !== "string" || !/^\d+$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

export function percentToBps(text: string) {
  if (typeof text !== "string") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  return match
    ? integer(match[1] + (match[2] ?? "").padEnd(2, "0"), 0, 10000)
    : null;
}

export function discountIsOff(draft: BillingDraft) {
  return (
    integer(draft.months, 0, 24) === 0 && percentToBps(draft.percent) === 0
  );
}

// Preserve the text being edited. Invalid entries must still reach validation.
export function billingFieldChanged(
  field: keyof BillingDraft,
  original: BillingDraft,
  draft: BillingDraft,
) {
  const value = draft[field];
  if (field === "cycle" || field === "first") return value !== original[field];
  if (field === "percent")
    return percentToBps(value) !== percentToBps(original.percent);
  return integer(value, 0, 28) !== Number(original[field]);
}

function option<T extends string>(
  labels: Record<T, string>,
  key: string,
): key is T {
  return typeof key === "string" && Object.hasOwn(labels, key);
}

export function billingSource(
  institute: string,
  saved: BillingSettings | null,
): BillingSource | null {
  if (
    typeof institute !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(institute)
  )
    return null;
  if (
    saved !== null &&
    (!saved ||
      saved.institute_id !== institute ||
      !Number.isSafeInteger(saved.version) ||
      saved.version < 1 ||
      (saved.generation_mode !== "manual" &&
        saved.generation_mode !== "automatic") ||
      !option(cycles, saved.billing_cycle) ||
      !option(firstMonths, saved.first_month_mode) ||
      ![
        saved.due_day,
        saved.free_last_n_days,
        saved.advance_discount_min_months,
        saved.advance_discount_bps,
      ].every(Number.isSafeInteger))
  )
    return null;
  const source = Object.freeze({
    institute,
    version: saved?.version ?? null,
    generation: saved?.generation_mode ?? "manual",
    original: Object.freeze({
      cycle: saved?.billing_cycle ?? "calendar_month",
      first: saved?.first_month_mode ?? "pro_rata",
      freeDays: String(saved?.free_last_n_days ?? 0),
      dueDay: String(saved?.due_day ?? 10),
      months: String(saved?.advance_discount_min_months ?? 0),
      percent: formatBpsToPercent(saved?.advance_discount_bps ?? 0).replace(
        "%",
        "",
      ),
    }),
  });
  return buildBillingPayload(source, source.original).ok ? source : null;
}

export type BillingErrors = Partial<Record<keyof BillingDraft, string>>;

// 000700 replaces the entire row. The dispatch layer alone will own request keys.
export function buildBillingPayload(
  source: BillingSource,
  draft: BillingDraft,
):
  { ok: true; payload: BillingPayload } | { ok: false; errors: BillingErrors } {
  const errors: BillingErrors = {};
  const free = integer(draft.freeDays, 0, 28);
  const due = integer(draft.dueDay, 1, 28);
  const months = integer(draft.months, 0, 24);
  const bps = percentToBps(draft.percent);
  const cycle = draft.cycle,
    first = draft.first;
  if (!option(cycles, cycle)) errors.cycle = "Choose a billing cycle.";
  if (!option(firstMonths, first))
    errors.first = "Choose how to charge the first month.";
  if (free === null) errors.freeDays = "Enter a whole number from 0 to 28.";
  if (due === null) errors.dueDay = "Enter a whole number from 1 to 28.";
  if (months === null) errors.months = "Enter a whole number from 0 to 24.";
  if (bps === null)
    errors.percent = "Enter 0 to 100 with up to two decimal places.";
  // SQL accepts one-sided settings. Preserve a saved pair on unrelated edits.
  if (
    months !== null &&
    bps !== null &&
    (months === 0) !== (bps === 0) &&
    (months !== Number(source.original.months) ||
      bps !== percentToBps(source.original.percent))
  ) {
    errors[months === 0 ? "months" : "percent"] =
      "Complete both values or turn off the discount.";
  }
  if (
    free === null ||
    due === null ||
    months === null ||
    bps === null ||
    !option(cycles, cycle) ||
    !option(firstMonths, first) ||
    Object.keys(errors).length
  )
    return { ok: false, errors };
  return {
    ok: true,
    payload: {
      p_institute_id: source.institute,
      p_expected_version: source.version,
      p_generation_mode: source.generation,
      p_billing_cycle: cycle,
      p_first_month_mode: first,
      p_free_last_n_days: free,
      p_due_day: due,
      p_advance_discount_min_months: months,
      p_advance_discount_bps: bps,
    },
  };
}
