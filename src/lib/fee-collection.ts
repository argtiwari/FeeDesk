import {
  calculateAdvanceDiscountPaise,
  calculateConcessionPaise,
  validateManualAllocations,
  validateSplitPayment,
} from "./fee-math";
import type {
  BillingSettings,
  ConcessionRecord,
  FeeCharge,
  FeeRule,
  PaymentRecord,
  DerivedCharge,
  PaymentAllocation,
  PaymentSplit,
  StudentAccountSummary,
} from "./fee-types";

export type CollectionDraft = {
  studentId: string;
  splits: PaymentSplit[];
  allocations: PaymentAllocation[];
  applyCredit: boolean;
  auto?: boolean;
  note?: string;
  idempotencyKey: string;
  replacesPaymentId?: string;
};

// The UI selects gross balances. The same calculation runs at review and commit.
// The ledger only records the credit actually spent and the fresh cash received.
export function prepareCollection(
  account: StudentAccountSummary,
  draft: Pick<
    CollectionDraft,
    "splits" | "allocations" | "applyCredit" | "auto"
  >,
  settings: BillingSettings | null,
) {
  const invalid = (error: string) => ({ ok: false as const, error });
  const split = draft.splits.length
    ? validateSplitPayment(draft.splits)
    : { ok: true as const, totalPaise: 0 };
  if (!split.ok) return split;
  const fresh = split.totalPaise;
  const availableCredit = draft.applyCredit ? account.creditBalancePaise : 0;
  const available = fresh + availableCredit;
  if (
    !Number.isSafeInteger(available) ||
    !Number.isSafeInteger(account.creditBalancePaise + fresh)
  )
    return invalid("Amount is too large.");
  const amounts: Record<string, number> = Object.create(null);
  for (const a of draft.allocations) {
    if (
      a.chargeId in amounts ||
      !Number.isSafeInteger(a.amountPaise) ||
      a.amountPaise <= 0
    )
      return invalid("Invalid or repeated fee line.");
    amounts[a.chargeId] = a.amountPaise;
  }
  const result = validateManualAllocations(account.charges, amounts, available);
  if (!result.ok) return result;

  // Only fully funded future tuition months qualify. Round once across the
  // eligible balance, then distribute the paise by cumulative differences.
  const byId = new Map(account.charges.map((c) => [c.id, c]));
  const eligible = result.allocations.filter((a) => {
    const c = byId.get(a.chargeId)!;
    return c.isFuture && c.categoryId === "tuition" && c.paidPaise === 0;
  });
  const discounts = new Map<string, number>();
  let advanceDiscountPaise = 0,
    months = 0;
  if (settings) {
    // Oldest-first may have put the entire discount shortfall on the last month.
    // Manual amounts, on the other hand, are explicit per-line upper bounds.
    const periods = new Set<string>();
    let gross = 0,
      offered = 0;
    for (const a of eligible) {
      const c = byId.get(a.chargeId)!;
      if (!Number.isSafeInteger(gross + c.balancePaise))
        return invalid("Amount is too large.");
      const next = calculateAdvanceDiscountPaise(
        settings.advanceDiscountMinMonths,
        gross + c.balancePaise,
        settings,
      );
      const discount = next - advanceDiscountPaise;
      const sufficient = draft.auto
        ? offered + a.amountPaise >= gross + c.balancePaise - next
        : a.amountPaise >= c.balancePaise - discount;
      if (!sufficient || discount >= c.balancePaise) continue;
      periods.add(c.periodMonth);
      gross += c.balancePaise;
      offered += a.amountPaise;
      discounts.set(c.id, discount);
      advanceDiscountPaise = next;
    }
    months = periods.size;
    if (
      months < settings.advanceDiscountMinMonths ||
      advanceDiscountPaise === 0
    ) {
      discounts.clear();
      advanceDiscountPaise = 0;
    }
  }
  let allocated = 0;
  const allocations = result.allocations.map((a) => {
    const c = byId.get(a.chargeId)!;
    const discount = discounts.get(c.id) ?? 0;
    const amountPaise = discounts.has(c.id)
      ? c.balancePaise - discount
      : a.amountPaise;
    allocated += amountPaise;
    return {
      ...a,
      amountPaise,
      advanceDiscountPaise: discount,
      assessedLatePaise: c.lateFeeGrossPaise,
    };
  });
  const creditUsedPaise = Math.min(allocated, availableCredit);
  const creditAddedPaise = fresh - (allocated - creditUsedPaise);
  return {
    ok: true as const,
    allocations,
    creditUsedPaise,
    creditAddedPaise,
    advanceDiscountPaise,
    months,
    totalFresh: fresh,
  };
}

export function waivablePrincipal(c: DerivedCharge) {
  return Math.max(0, c.netDueBeforeLatePaise - c.paidPaise);
}

export function tuitionForDate(
  rules: FeeRule[],
  targets: Record<FeeRule["scope"], string | undefined>,
  date: string,
  defaults: { batch?: number; class?: number },
) {
  for (const scope of ["student", "batch", "class"] as const) {
    const matching = rules.filter(
      (r) =>
        r.categoryId === "tuition" &&
        r.scope === scope &&
        r.targetId === targets[scope],
    );
    const rule = matching
      .filter((r) => r.status === "active" && r.effectiveFrom <= date)
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.localeCompare(a.createdAt),
      )[0];
    if (rule) return rule.amountPaise;
    if (
      scope !== "student" &&
      !matching.some((r) =>
        r.id.startsWith(scope === "batch" ? "rule-bat-" : "rule-cls-"),
      ) &&
      defaults[scope] !== undefined
    )
      return defaults[scope];
  }
  return undefined;
}

export function applyConcession(
  c: FeeCharge,
  rule: ConcessionRecord,
  fromMonth: string,
  payments: PaymentRecord[],
) {
  if (
    rule.status !== "active" ||
    c.studentId !== rule.studentId ||
    (rule.categoryId !== "all" && c.categoryId !== rule.categoryId) ||
    c.periodMonth < fromMonth ||
    c.dueDate < rule.effectiveFrom ||
    (rule.expiresOn && c.dueDate > rule.expiresOn) ||
    c.discountPaise > 0 ||
    payments.some(
      (p) =>
        p.studentId === c.studentId &&
        p.status === "completed" &&
        p.allocations.some((a) => a.chargeId === c.id),
    )
  )
    return c;
  const discountPaise = calculateConcessionPaise(
    c.originalPaise - c.waiverPaise,
    rule,
  );
  return discountPaise > 0
    ? { ...c, discountPaise, discountNote: rule.label }
    : c;
}
