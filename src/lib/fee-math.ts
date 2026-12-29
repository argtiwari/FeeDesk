import {
  type BillingSettings,
  type ConcessionRecord,
  type DerivedCharge,
  type FeeCharge,
  type LateFeePolicy,
  type LateFeeWaiver,
  type PaymentAllocation,
  type PaymentMethod,
  type PaymentRecord,
  type PaymentSplit,
  type RefundRecord,
  type StatementRow,
  type StudentAccountSummary,
} from "./fee-types";

// ---------------------------------------------------------------------------
// Deterministic integer-paise arithmetic (ZERO floating-point math)
// Rounding rule: ROUND HALF UP (0.5 -> 1) on non-negative integer ratios.
// ---------------------------------------------------------------------------

export function roundHalfUpDiv(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) return 0;
  if (numerator <= 0n) return 0;
  const q = numerator / denominator;
  const r = numerator % denominator;
  return Number(r * 2n >= denominator ? q + 1n : q);
}

const inrInt = new Intl.NumberFormat("en-IN");

export function formatMoneyINR(paise: number): string {
  const safe = Math.trunc(paise);
  const sign = safe < 0 ? "−" : "";
  const abs = BigInt(Math.abs(safe));
  const rupees = abs / 100n;
  const rem = Number(abs % 100n);
  return `${sign}₹${inrInt.format(rupees)}${rem ? "." + String(rem).padStart(2, "0") : ""}`;
}

export function parseMoneyRupees(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const input = raw.trim().replace(/^₹\s*/, "");
  if (
    input.includes(",") &&
    !/^\d{1,2}(,\d{2})*,\d{3}(\.\d{1,2})?$|^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(
      input,
    )
  )
    return { ok: false, error: "Check the grouping of digits." };
  const cleaned = input.replaceAll(",", "");
  if (!cleaned) return { ok: true, value: 0 };
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return {
      ok: false,
      error: "Enter a valid amount (digits with up to 2 decimal places).",
    };
  }
  const [whole, frac = ""] = cleaned.split(".");
  const paise = Number(whole + frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise < 0) {
    return { ok: false, error: "Amount is too large." };
  }
  return { ok: true, value: paise };
}

export function parsePercentToBps(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const cleaned = raw.trim().replace(/[%\s]/g, "");
  if (!cleaned)
    return { ok: false, error: "Enter a percentage between 0 and 100." };
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return { ok: false, error: "Use up to 2 decimal places (e.g. 12.5)." };
  }
  const [whole, frac = ""] = cleaned.split(".");
  const bps = Number(whole + frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
    return { ok: false, error: "Percentage must be between 0% and 100%." };
  }
  return { ok: true, value: bps };
}

// ---------------------------------------------------------------------------
// Asia/Kolkata business date & calendar helpers (month-end & leap-year safe)
// ---------------------------------------------------------------------------

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month1to12: number): number {
  if (month1to12 === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month1to12)) return 30;
  return 31;
}

export function formatMonthLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatISTDate(isoDate: string): string {
  const datePart = isoDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return isoDate;
  const [y, m, d] = datePart.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatISTDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

// Deterministic largest-remainder (Hamilton) rounding so percentages always sum to 100%.
export function computeRoundedPercentages(values: number[]): number[] {
  const safe = values.map((v) => Math.max(0, Math.trunc(v)));
  const total = safe.reduce((s, v) => s + BigInt(v), 0n);
  if (total === 0n) return safe.map(() => 0);
  const scaled = safe.map((v, i) => {
    const num = BigInt(v) * 100n;
    const t = total;
    return {
      i,
      floor: Number(num / t),
      rem: num % t,
    };
  });
  let remaining = 100 - scaled.reduce((s, x) => s + x.floor, 0);
  const byRem = [...scaled].sort((a, b) =>
    b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i,
  );
  const result = scaled.map((x) => x.floor);
  for (let k = 0; k < byRem.length && remaining > 0; k++) {
    result[byRem[k].i] += 1;
    remaining -= 1;
  }
  return result;
}

export function sortPaymentsNewestFirst(
  payments: PaymentRecord[],
): PaymentRecord[] {
  return [...payments].sort((a, b) => {
    const ta = Date.parse(a.paidAtIso) || 0;
    const tb = Date.parse(b.paidAtIso) || 0;
    if (tb !== ta) return tb - ta;
    return b.receiptNo.localeCompare(a.receiptNo);
  });
}

// Duplicate-amount warning within a short counter window (separate from idempotency key).
export function findRecentDuplicatePayment(
  payments: PaymentRecord[],
  studentId: string,
  amountPaise: number,
  nowIso: string,
  windowMinutes = 10,
): PaymentRecord | undefined {
  if (amountPaise <= 0) return undefined;
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) return undefined;
  const maxAgeMs = windowMinutes * 60 * 1000;
  return sortPaymentsNewestFirst(payments).find((p) => {
    if (p.studentId !== studentId || p.status !== "completed") return false;
    if (p.totalReceivedPaise !== amountPaise) return false;
    const pMs = Date.parse(p.paidAtIso);
    if (Number.isNaN(pMs)) return false;
    const delta = nowMs - pMs;
    return delta >= 0 && delta <= maxAgeMs;
  });
}

// Blocks reversing a receipt whose overpayment credit has already been consumed or refunded.
export function canReversePayment(
  payment: PaymentRecord,
  allPayments: PaymentRecord[],
  allRefunds: RefundRecord[],
): { ok: true } | { ok: false; error: string } {
  if (payment.status !== "completed") {
    return { ok: false, error: "This receipt is already cancelled." };
  }
  if (payment.creditAddedPaise <= 0) return { ok: true };

  const otherActive = allPayments.filter(
    (p) =>
      p.studentId === payment.studentId &&
      p.status === "completed" &&
      p.id !== payment.id,
  );
  // A later deposit cannot fund an earlier withdrawal retroactively.
  const changes = [
    ...otherActive.map((p) => ({
      at: Date.parse(p.paidAtIso),
      delta: p.creditAddedPaise - p.creditUsedPaise,
    })),
    ...allRefunds
      .filter((r) => r.studentId === payment.studentId)
      .map((r) => ({ at: Date.parse(r.createdAt), delta: -r.amountPaise })),
  ].sort((a, b) => a.at - b.at || b.delta - a.delta);
  let balance = 0,
    shortfall = 0;
  for (const { delta } of changes) {
    balance += delta;
    shortfall = Math.max(shortfall, -balance);
  }
  if (shortfall > 0) {
    return {
      ok: false,
      error: `Cannot reverse ${payment.receiptNo}: ${formatMoneyINR(shortfall)} of its unallocated credit has already been consumed or refunded. Reverse the dependent transaction first.`,
    };
  }
  return { ok: true };
}

export function addMonthsToYM(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

// Clamps day-of-month safely (e.g. 2026-01-31 + 1 month -> 2026-02-28; 2024-01-31 + 1 -> 2024-02-29).
export function addMonthsClamped(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const ym = addMonthsToYM(`${y}-${String(m).padStart(2, "0")}`, months);
  const [ny, nm] = ym.split("-").map(Number);
  const nd = Math.min(d, daysInMonth(ny, nm));
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function diffDaysUTC(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / 86400000);
}

// ---------------------------------------------------------------------------
// First-month billing preview (full, pro-rata, next month, free last N days)
// ---------------------------------------------------------------------------

export type FirstMonthPreview = {
  joinDate: string;
  monthlyFeePaise: number;
  registrationFeePaise: number;
  firstMonthTuitionPaise: number;
  firstMonthWaivedDays: number;
  totalDaysInMonth: number;
  billableDays: number;
  monthlyStartsOn: string; // YYYY-MM-DD
  totalDueOnJoiningPaise: number;
  appliedRule: "free_last_n_days" | "next_month" | "pro_rata" | "full";
  explanation: string;
};

export function calculateFirstMonthCharge(
  joinDate: string,
  monthlyFeePaise: number,
  registrationFeePaise: number,
  settings: Pick<BillingSettings, "firstMonthMode" | "freeLastNDays">,
): FirstMonthPreview {
  const [y, m, d] = joinDate.split("-").map(Number);
  const dim = daysInMonth(y, m);
  const billableDays = dim - d + 1;
  const freeN = Math.max(0, Math.min(dim, Math.trunc(settings.freeLastNDays)));
  const currentYM = `${y}-${String(m).padStart(2, "0")}`;
  const nextMonthStart = `${addMonthsToYM(currentYM, 1)}-01`;
  const reg = Math.max(0, Math.trunc(registrationFeePaise));
  const monthly = Math.max(0, Math.trunc(monthlyFeePaise));

  // Last N days free check: e.g. Dec (31 days), freeN=7 -> days 25..31 are free (billableDays <= 7).
  if (freeN > 0 && billableDays <= freeN) {
    return {
      joinDate,
      monthlyFeePaise: monthly,
      registrationFeePaise: reg,
      firstMonthTuitionPaise: 0,
      firstMonthWaivedDays: billableDays,
      totalDaysInMonth: dim,
      billableDays,
      monthlyStartsOn: nextMonthStart,
      totalDueOnJoiningPaise: reg,
      appliedRule: "free_last_n_days",
      explanation: `Joined within the last ${freeN} days of the month (${billableDays} day${billableDays === 1 ? "" : "s"} left). Charge registration only; monthly fee starts ${nextMonthStart}.`,
    };
  }

  if (settings.firstMonthMode === "next_month") {
    return {
      joinDate,
      monthlyFeePaise: monthly,
      registrationFeePaise: reg,
      firstMonthTuitionPaise: 0,
      firstMonthWaivedDays: billableDays,
      totalDaysInMonth: dim,
      billableDays,
      monthlyStartsOn: nextMonthStart,
      totalDueOnJoiningPaise: reg,
      appliedRule: "next_month",
      explanation: `First-month billing is set to start from the 1st of next month (${nextMonthStart}).`,
    };
  }

  if (settings.firstMonthMode === "pro_rata") {
    const proRata = roundHalfUpDiv(
      BigInt(monthly) * BigInt(billableDays),
      BigInt(dim),
    );
    return {
      joinDate,
      monthlyFeePaise: monthly,
      registrationFeePaise: reg,
      firstMonthTuitionPaise: proRata,
      firstMonthWaivedDays: dim - billableDays,
      totalDaysInMonth: dim,
      billableDays,
      monthlyStartsOn: joinDate,
      totalDueOnJoiningPaise: reg + proRata,
      appliedRule: "pro_rata",
      explanation: `Pro-rata: ${billableDays}/${dim} days × ${formatMoneyINR(monthly)} = ${formatMoneyINR(proRata)} (rounded half-up to nearest paisa).`,
    };
  }

  return {
    joinDate,
    monthlyFeePaise: monthly,
    registrationFeePaise: reg,
    firstMonthTuitionPaise: monthly,
    firstMonthWaivedDays: 0,
    totalDaysInMonth: dim,
    billableDays: dim,
    monthlyStartsOn: `${currentYM}-01`,
    totalDueOnJoiningPaise: reg + monthly,
    appliedRule: "full",
    explanation: `Full first-month tuition (${formatMoneyINR(monthly)}) plus registration (${formatMoneyINR(reg)}).`,
  };
}

// ---------------------------------------------------------------------------
// Discounts, Scholarships, Advance Discounts & Overlap Protection
// ---------------------------------------------------------------------------

export function calculateConcessionPaise(
  originalPaise: number,
  concession: Pick<ConcessionRecord, "kind" | "value">,
): number {
  const base = Math.max(0, Math.trunc(originalPaise));
  if (concession.kind === "full_scholarship") return base;
  if (concession.kind === "fixed") {
    return Math.min(base, Math.max(0, Math.trunc(concession.value)));
  }
  const bps = Math.max(0, Math.min(10000, Math.trunc(concession.value)));
  return Math.min(base, roundHalfUpDiv(BigInt(base) * BigInt(bps), 10000n));
}

export function calculateAdvanceDiscountPaise(
  futureMonthsCount: number,
  futureSelectedPaise: number,
  settings: Pick<
    BillingSettings,
    "advanceDiscountMinMonths" | "advanceDiscountBps"
  >,
): number {
  if (
    settings.advanceDiscountBps <= 0 ||
    settings.advanceDiscountMinMonths <= 0 ||
    futureMonthsCount < settings.advanceDiscountMinMonths
  ) {
    return 0;
  }
  return roundHalfUpDiv(
    BigInt(Math.max(0, futureSelectedPaise)) *
      BigInt(Math.min(10000, settings.advanceDiscountBps)),
    10000n,
  );
}

// Prevents accidental overlapping active concessions on the same student + category.
export function hasOverlappingConcession(
  existing: ConcessionRecord[],
  candidate: Pick<
    ConcessionRecord,
    "studentId" | "categoryId" | "effectiveFrom" | "expiresOn"
  >,
  excludeId?: string,
): ConcessionRecord | undefined {
  const candEnd = candidate.expiresOn ?? "9999-12-31";
  return existing.find((c) => {
    if (c.id === excludeId || c.status === "expired") return false;
    if (c.studentId !== candidate.studentId) return false;
    const categoryClash =
      c.categoryId === "all" ||
      candidate.categoryId === "all" ||
      c.categoryId === candidate.categoryId;
    if (!categoryClash) return false;
    const cEnd = c.expiresOn ?? "9999-12-31";
    return candidate.effectiveFrom <= cEnd && c.effectiveFrom <= candEnd;
  });
}

// ---------------------------------------------------------------------------
// Late Fee Calculation (default OFF, NO compounding, NO late fee on waived)
// ---------------------------------------------------------------------------

export function calculateLateFeePaise(
  charge: Pick<
    FeeCharge,
    "originalPaise" | "discountPaise" | "waiverPaise" | "dueDate"
  >,
  paidBeforeLatePaise: number,
  todayIso: string,
  policy: LateFeePolicy,
): { grossPaise: number; daysPastDue: number; isOverdue: boolean } {
  const netBase = Math.max(
    0,
    charge.originalPaise - charge.discountPaise - charge.waiverPaise,
  );
  // Fully waived or fully settled -> never overdue, zero late fee!
  if (netBase === 0 || paidBeforeLatePaise >= netBase) {
    return { grossPaise: 0, daysPastDue: 0, isOverdue: false };
  }

  const rawDaysLate = diffDaysUTC(charge.dueDate, todayIso);
  const isOverdue = rawDaysLate > 0;
  if (!policy.enabled || !isOverdue) {
    return { grossPaise: 0, daysPastDue: Math.max(0, rawDaysLate), isOverdue };
  }

  if (!policy.applyOnPartialBalance && paidBeforeLatePaise > 0) {
    return { grossPaise: 0, daysPastDue: rawDaysLate, isOverdue };
  }

  const chargeableDays =
    rawDaysLate - Math.max(0, Math.trunc(policy.graceDays));
  if (chargeableDays <= 0) {
    return { grossPaise: 0, daysPastDue: rawDaysLate, isOverdue };
  }

  // Non-compounding linear formula
  const rawFee =
    policy.mode === "fixed"
      ? Math.max(0, Math.trunc(policy.amountPaise))
      : Math.max(0, Math.trunc(policy.amountPaise)) * chargeableDays;

  const grossPaise =
    policy.maxCapPaise > 0 ? Math.min(rawFee, policy.maxCapPaise) : rawFee;
  return { grossPaise, daysPastDue: rawDaysLate, isOverdue };
}

// ---------------------------------------------------------------------------
// Authoritative Student Account Derivation (single source of truth)
// ---------------------------------------------------------------------------

export function waivableLateFee(line: DerivedCharge) {
  return Math.min(line.balancePaise, line.lateFeeNetPaise);
}

export function recordLateFeeWaiver(
  line: DerivedCharge,
  role: import("./student-types").UserRole,
  event: LateFeeWaiver,
): LateFeeWaiver[] | null {
  if (
    role !== "admin" ||
    line.id !== event.chargeId ||
    !event.reason.trim() ||
    !event.waivedBy.trim() ||
    event.assessedLatePaise !== line.lateFeeGrossPaise ||
    !Number.isSafeInteger(event.amountPaise) ||
    event.amountPaise <= 0 ||
    event.amountPaise > waivableLateFee(line) ||
    line.lateFeeWaivers?.some((w) => w.id === event.id)
  )
    return null;
  return [
    ...(line.lateFeeWaivers ?? []),
    { ...event, reason: event.reason.trim() },
  ];
}

export function deriveStudentAccount(
  studentId: string,
  allCharges: FeeCharge[],
  allPayments: PaymentRecord[],
  allRefunds: RefundRecord[],
  todayIso: string,
  latePolicy: LateFeePolicy,
): StudentAccountSummary {
  const currentYM = todayIso.slice(0, 7);
  const activePayments = allPayments.filter(
    (p) => p.studentId === studentId && p.status === "completed",
  );
  const studentRefunds = allRefunds.filter((r) => r.studentId === studentId);

  const allocByCharge = new Map<string, number>();
  const advanceByCharge = new Map<string, number>();
  const assessedLate = new Map<string, number>();
  let creditAdded = 0;
  let creditUsed = 0;

  for (const p of activePayments) {
    creditAdded += p.creditAddedPaise;
    creditUsed += p.creditUsedPaise;
    for (const a of p.allocations) {
      if (a.advanceDiscountPaise)
        advanceByCharge.set(
          a.chargeId,
          (advanceByCharge.get(a.chargeId) ?? 0) + a.advanceDiscountPaise,
        );
      if (a.assessedLatePaise)
        assessedLate.set(a.chargeId, a.assessedLatePaise);
      allocByCharge.set(
        a.chargeId,
        (allocByCharge.get(a.chargeId) ?? 0) + a.amountPaise,
      );
    }
  }
  const refundedTotal = studentRefunds.reduce((s, r) => s + r.amountPaise, 0);
  const rawCreditNet = creditAdded - creditUsed - refundedTotal;
  const creditBalancePaise = Math.max(0, rawCreditNet);
  const creditShortfallPaise = rawCreditNet < 0 ? -rawCreditNet : 0;

  const charges: DerivedCharge[] = allCharges
    .filter((c) => c.studentId === studentId)
    .sort((a, b) =>
      a.dueDate === b.dueDate
        ? a.id.localeCompare(b.id)
        : a.dueDate.localeCompare(b.dueDate),
    )
    .map((source) => {
      const discountPaise = Math.min(
        source.originalPaise,
        source.discountPaise + (advanceByCharge.get(source.id) ?? 0),
      );
      const c = {
        ...source,
        discountPaise,
        waiverPaise: Math.min(
          source.waiverPaise,
          source.originalPaise - discountPaise,
        ),
      };
      const paidPaise = allocByCharge.get(c.id) ?? 0;
      const netDueBeforeLatePaise = Math.max(
        0,
        c.originalPaise - c.discountPaise - c.waiverPaise,
      );
      const late = calculateLateFeePaise(c, paidPaise, todayIso, latePolicy);
      // Freeze the gross assessment, never the net after concessions.
      const lateFeeGrossPaise =
        c.lateFeeWaivers?.[0]?.assessedLatePaise ??
        assessedLate.get(c.id) ??
        late.grossPaise;
      const waivedLate =
        c.lateFeeWaivers?.reduce((sum, w) => sum + w.amountPaise, 0) ?? 0;
      const lateFeeNetPaise = Math.max(0, lateFeeGrossPaise - waivedLate);
      const totalChargeablePaise = netDueBeforeLatePaise + lateFeeNetPaise;
      const balancePaise = Math.max(0, totalChargeablePaise - paidPaise);
      const isFuture = c.periodMonth > currentYM;

      let status: DerivedCharge["status"];
      if (netDueBeforeLatePaise === 0 && c.waiverPaise > 0) status = "waived";
      else if (balancePaise === 0) status = "paid";
      else if (paidPaise > 0) status = "partial";
      else if (isFuture) status = "future";
      else status = "unpaid";

      return {
        ...c,
        isFuture,
        paidPaise,
        lateFeeGrossPaise,
        lateFeeNetPaise,
        netDueBeforeLatePaise,
        totalChargeablePaise,
        balancePaise,
        status,
        isOverdue: !isFuture && c.dueDate < todayIso && balancePaise > 0,
        daysPastDue:
          balancePaise > 0 ? Math.max(0, diffDaysUTC(c.dueDate, todayIso)) : 0,
      };
    });

  let previousDuesPaise = 0;
  let currentFeesPaise = 0;
  let futureChargesPaise = 0;
  let futureAllocatedPaidPaise = 0;
  let totalOriginalPaise = 0;
  let totalDiscountsPaise = 0;
  let totalWaiversPaise = 0;
  let totalLateFeesPaise = 0;
  let totalPaidAllocatedPaise = 0;
  let oldestDueDays = 0;

  for (const c of charges) {
    totalOriginalPaise += c.originalPaise;
    totalDiscountsPaise += c.discountPaise;
    totalWaiversPaise +=
      c.waiverPaise + (c.lateFeeGrossPaise - c.lateFeeNetPaise);
    totalLateFeesPaise += c.lateFeeNetPaise;
    totalPaidAllocatedPaise += c.paidPaise;
    if (c.isFuture) {
      futureChargesPaise += c.balancePaise;
      futureAllocatedPaidPaise += c.paidPaise;
    } else if (c.isOverdue) {
      previousDuesPaise += c.balancePaise;
      if (c.daysPastDue > oldestDueDays) oldestDueDays = c.daysPastDue;
    } else {
      currentFeesPaise += c.balancePaise;
    }
  }

  const totalOutstandingPaise =
    previousDuesPaise + currentFeesPaise + futureChargesPaise;
  const netLedgerBalancePaise =
    totalOutstandingPaise - creditBalancePaise + creditShortfallPaise;
  const overdueAmountPaise = previousDuesPaise;
  const totalPayableNowPaise = Math.max(
    0,
    previousDuesPaise + currentFeesPaise - creditBalancePaise,
  );

  return {
    studentId,
    charges,
    previousDuesPaise,
    currentFeesPaise,
    futureChargesPaise,
    totalOriginalPaise,
    totalDiscountsPaise,
    totalWaiversPaise,
    totalLateFeesPaise,
    totalPaidAllocatedPaise,
    creditBalancePaise,
    creditShortfallPaise,
    futureAllocatedPaidPaise,
    totalOutstandingPaise,
    netLedgerBalancePaise,
    overdueAmountPaise,
    totalPayableNowPaise,
    oldestDueDays,
  };
}

// ---------------------------------------------------------------------------
// Payment Allocation (Auto Oldest-Dues-First & Manual Validation)
// ---------------------------------------------------------------------------

export function allocatePaymentOldestFirst(
  charges: DerivedCharge[],
  totalAvailablePaise: number,
  includeFuture = true,
): { allocations: PaymentAllocation[]; creditAddedPaise: number } {
  let remaining = Math.max(0, Math.trunc(totalAvailablePaise));
  const sorted = [...charges]
    .filter((c) => c.balancePaise > 0 && (includeFuture || !c.isFuture))
    .sort((a, b) =>
      a.dueDate === b.dueDate
        ? a.id.localeCompare(b.id)
        : a.dueDate.localeCompare(b.dueDate),
    );

  const allocations: PaymentAllocation[] = [];
  for (const c of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, c.balancePaise);
    allocations.push({
      chargeId: c.id,
      periodMonth: c.periodMonth,
      description: c.description,
      categoryLabel: c.categoryLabel,
      amountPaise: take,
      isFuture: c.isFuture,
    });
    remaining -= take;
  }

  return { allocations, creditAddedPaise: remaining };
}

export function validateManualAllocations(
  charges: DerivedCharge[],
  manualMap: Record<string, number>,
  totalAvailablePaise: number,
):
  | { ok: true; allocations: PaymentAllocation[]; creditAddedPaise: number }
  | { ok: false; error: string } {
  if (!Number.isSafeInteger(totalAvailablePaise) || totalAvailablePaise < 0)
    return { ok: false, error: "Invalid payment amount." };
  const chargeMap = new Map(charges.map((c) => [c.id, c]));
  let allocated = 0;
  const allocations: PaymentAllocation[] = [];

  for (const [chargeId, rawAmt] of Object.entries(manualMap)) {
    const amt = rawAmt;
    if (!Number.isSafeInteger(amt) || amt < 0)
      return { ok: false, error: "Invalid fee allocation." };
    if (amt <= 0) continue;
    const charge = chargeMap.get(chargeId);
    if (!charge)
      return { ok: false, error: "Selected fee line no longer exists." };
    if (amt > charge.balancePaise) {
      return {
        ok: false,
        error: `Allocated amount for ${charge.description} exceeds its balance (${formatMoneyINR(charge.balancePaise)}).`,
      };
    }
    allocated += amt;
    allocations.push({
      chargeId: charge.id,
      periodMonth: charge.periodMonth,
      description: charge.description,
      categoryLabel: charge.categoryLabel,
      amountPaise: amt,
      isFuture: charge.isFuture,
    });
  }

  if (allocated > totalAvailablePaise) {
    return {
      ok: false,
      error: `Allocated total (${formatMoneyINR(allocated)}) exceeds payment + credit (${formatMoneyINR(totalAvailablePaise)}).`,
    };
  }

  allocations.sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
  return {
    ok: true,
    allocations,
    creditAddedPaise: totalAvailablePaise - allocated,
  };
}

export function validateSplitPayment(
  splits: PaymentSplit[],
): { ok: true; totalPaise: number } | { ok: false; error: string } {
  if (!splits.length) {
    return { ok: false, error: "Add at least one payment method." };
  }
  let total = 0;
  for (const s of splits) {
    if (!Number.isSafeInteger(s.amountPaise) || s.amountPaise <= 0) {
      return { ok: false, error: `Enter a positive amount for ${s.method}.` };
    }
    total += s.amountPaise;
    if (!Number.isSafeInteger(total))
      return { ok: false, error: "Payment total is too large." };
  }
  return { ok: true, totalPaise: total };
}

export function isDuplicatePaymentSubmission(
  payments: Pick<PaymentRecord, "idempotencyKey">[],
  key: string,
): boolean {
  return Boolean(key) && payments.some((p) => p.idempotencyKey === key);
}

// ---------------------------------------------------------------------------
// Student Fee Statement Ledger (opening + transactions + closing balance)
// Convention: positive running balance = student owes; negative = advance/credit.
// ---------------------------------------------------------------------------

export function buildStudentStatement(
  studentId: string,
  fromDate: string,
  toDate: string,
  allCharges: FeeCharge[],
  allPayments: PaymentRecord[],
  allRefunds: RefundRecord[],
  todayIso: string,
  latePolicy: LateFeePolicy,
  options?: { redactSensitiveNotes?: boolean },
): {
  openingBalancePaise: number;
  closingBalancePaise: number;
  currentPayableNowPaise: number;
  upcomingChargesPaise: number;
  creditBalancePaise: number;
  rows: StatementRow[];
} {
  const redact = Boolean(options?.redactSensitiveNotes);
  const account = deriveStudentAccount(
    studentId,
    allCharges,
    allPayments,
    allRefunds,
    todayIso,
    latePolicy,
  );

  type RawEvent = Omit<StatementRow, "runningBalancePaise">;
  const events: RawEvent[] = [];
  const postedAt = new Map<string, number>();

  for (const c of account.charges) {
    events.push({
      id: `chg-${c.id}`,
      date: c.dueDate,
      kind: "charge",
      label: c.description,
      ref: formatMonthLabel(c.periodMonth),
      debitPaise: c.originalPaise,
      creditPaise: 0,
    });
    if (c.discountPaise > 0) {
      events.push({
        id: `disc-${c.id}`,
        date: c.dueDate,
        kind: "discount",
        label: redact
          ? "Approved fee discount"
          : `Discount: ${c.discountNote || c.description}`,
        ref: formatMonthLabel(c.periodMonth),
        debitPaise: 0,
        creditPaise: c.discountPaise,
      });
    }
    if (c.waiverPaise > 0) {
      events.push({
        id: `wav-${c.id}`,
        date: c.dueDate,
        kind: "waiver",
        label: redact
          ? `Approved fee waiver (${formatMonthLabel(c.periodMonth)})`
          : `Waiver: ${c.waiverNote || c.description}`,
        ref: formatMonthLabel(c.periodMonth),
        debitPaise: 0,
        creditPaise: c.waiverPaise,
      });
    }
    if (c.lateFeeGrossPaise > 0) {
      events.push({
        id: `late-${c.id}`,
        date: c.dueDate,
        kind: "late_fee",
        label: `Late fee: ${c.description}`,
        ref: formatMonthLabel(c.periodMonth),
        debitPaise: c.lateFeeGrossPaise,
        creditPaise: 0,
      });
    }
    for (const w of c.lateFeeWaivers ?? []) {
      postedAt.set("late-waiver-" + w.id, Date.parse(w.createdAt));
      events.push({
        id: "late-waiver-" + w.id,
        date: new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Asia/Kolkata",
        }).format(new Date(w.createdAt)),
        kind: "waiver",
        label: redact
          ? "Late fee waiver"
          : `Late fee waiver by ${w.waivedBy}: ${w.reason}`,
        ref: formatMonthLabel(c.periodMonth),
        debitPaise: 0,
        creditPaise: w.amountPaise,
      });
    }
  }

  for (const p of allPayments.filter((x) => x.studentId === studentId)) {
    const methodSummary = p.splits.map((s) => s.method).join(" + ");
    if (p.totalReceivedPaise > 0) {
      postedAt.set("pay-" + p.id, Date.parse(p.paidAtIso));
      events.push({
        id: `pay-${p.id}`,
        date: p.paidOn,
        kind: "payment",
        label: `Payment received (${methodSummary})`,
        ref: p.receiptNo,
        debitPaise: 0,
        creditPaise: p.totalReceivedPaise,
      });
    }
    if (p.creditUsedPaise > 0) {
      events.push({
        id: "apply-" + p.id,
        date: p.paidOn,
        kind: "credit_applied",
        label: "Existing credit applied " + formatMoneyINR(p.creditUsedPaise),
        ref: p.receiptNo,
        debitPaise: 0,
        creditPaise: 0,
      });
    }
    // If reversed, record offsetting debit entry on reversal date so history is never erased.
    if (p.status === "cancelled") {
      const revDate = p.reversedAt
        ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
            new Date(p.reversedAt),
          )
        : p.paidOn;
      events.push({
        id: `rev-${p.id}`,
        date: revDate,
        kind: "reversal",
        label: redact
          ? "Receipt cancelled"
          : `Receipt cancelled (${p.reversalReason || "Reversed"})`,
        ref: p.receiptNo,
        debitPaise: p.totalReceivedPaise,
        creditPaise: 0,
      });
    }
  }

  for (const r of allRefunds.filter((x) => x.studentId === studentId)) {
    events.push({
      id: `ref-${r.id}`,
      date: r.refundedOn,
      kind: "refund",
      label: redact
        ? `Credit refund (${r.method})`
        : `Credit refund (${r.method}) — ${r.reason}`,
      ref: r.refundNo,
      debitPaise: r.amountPaise,
      creditPaise: 0,
    });
  }

  const orderRank: Record<StatementRow["kind"], number> = {
    opening: 0,
    charge: 1,
    discount: 2,
    waiver: 3,
    late_fee: 4,
    payment: 5,
    credit_applied: 6,
    refund: 7,
    reversal: 8,
    closing: 9,
  };
  const rank = (e: RawEvent) =>
    postedAt.has(e.id) ? orderRank.payment : orderRank[e.kind];
  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const elapsed = (postedAt.get(a.id) ?? 0) - (postedAt.get(b.id) ?? 0);
    if (elapsed) return elapsed;
    if (a.kind !== b.kind) return orderRank[b.kind] - orderRank[a.kind];
    return a.id.localeCompare(b.id);
  });

  let opening = 0;
  const inRange: RawEvent[] = [];
  for (const ev of events) {
    if (ev.date < fromDate) opening += ev.debitPaise - ev.creditPaise;
    else if (ev.date <= toDate) inRange.push(ev);
  }

  const rows: StatementRow[] = [
    {
      id: "opening",
      date: fromDate,
      kind: "opening",
      label: "Opening balance",
      debitPaise: 0,
      creditPaise: 0,
      runningBalancePaise: opening,
    },
  ];
  let running = opening;
  for (const ev of inRange) {
    running += ev.debitPaise - ev.creditPaise;
    rows.push({ ...ev, runningBalancePaise: running });
  }
  rows.push({
    id: "closing",
    date: toDate,
    kind: "closing",
    label: "Closing balance",
    debitPaise: 0,
    creditPaise: 0,
    runningBalancePaise: running,
  });

  return {
    openingBalancePaise: opening,
    closingBalancePaise: running,
    currentPayableNowPaise: account.totalPayableNowPaise,
    upcomingChargesPaise: account.futureChargesPaise,
    creditBalancePaise: account.creditBalancePaise,
    rows,
  };
}

// ---------------------------------------------------------------------------
// Dashboard Totals (single consistent calculation across all screens)
// ---------------------------------------------------------------------------

export function computeFeeDashboardTotals(
  studentIds: string[],
  charges: FeeCharge[],
  payments: PaymentRecord[],
  refunds: RefundRecord[],
  todayIso: string,
  latePolicy: LateFeePolicy,
) {
  const currentYM = todayIso.slice(0, 7);
  const monthRefundPaise = refunds
    .filter(
      (r) => r.refundedOn.startsWith(currentYM) && r.refundedOn <= todayIso,
    )
    .reduce((sum, r) => sum + r.amountPaise, 0);
  let todayCollectionPaise = 0;
  let monthCollectionPaise = 0;
  const byMethod: Record<PaymentMethod, number> = {
    Cash: 0,
    UPI: 0,
    "Bank Transfer": 0,
    Cheque: 0,
    Other: 0,
  };

  for (const p of payments) {
    if (p.status !== "completed") continue;
    if (p.paidOn === todayIso) todayCollectionPaise += p.totalReceivedPaise;
    if (p.paidOn <= todayIso && p.paidOn.startsWith(currentYM)) {
      monthCollectionPaise += p.totalReceivedPaise;
      for (const s of p.splits) {
        byMethod[s.method] = (byMethod[s.method] ?? 0) + s.amountPaise;
      }
    }
  }

  let totalOutstandingPaise = 0;
  let overdueAmountPaise = 0;
  let currentDueOnlyPaise = 0;
  let upcomingChargesPaise = 0;
  let totalCreditsPaise = 0;
  let totalDiscountsPaise = 0;
  let totalWaiversPaise = 0;
  let overdueLateFeesPaise = 0;
  let pendingStudentCount = 0;

  const accounts = [...new Set(studentIds)].map((id) =>
    deriveStudentAccount(id, charges, payments, refunds, todayIso, latePolicy),
  );
  for (const a of accounts) {
    totalOutstandingPaise += a.previousDuesPaise + a.currentFeesPaise;
    overdueAmountPaise += a.overdueAmountPaise;
    currentDueOnlyPaise += a.currentFeesPaise;
    upcomingChargesPaise += a.futureChargesPaise;
    totalCreditsPaise += a.creditBalancePaise;
    totalDiscountsPaise += a.totalDiscountsPaise;
    totalWaiversPaise += a.totalWaiversPaise;
    for (const charge of a.charges)
      if (charge.isOverdue) overdueLateFeesPaise += waivableLateFee(charge);
    if (a.previousDuesPaise + a.currentFeesPaise > 0) pendingStudentCount += 1;
  }

  const methods: PaymentMethod[] = [
    "Cash",
    "UPI",
    "Bank Transfer",
    "Cheque",
    "Other",
  ];
  const pctValues = computeRoundedPercentages(
    methods.map((m) => byMethod[m] ?? 0),
  );
  const methodPercentages: Record<PaymentMethod, number> = {
    Cash: pctValues[0],
    UPI: pctValues[1],
    "Bank Transfer": pctValues[2],
    Cheque: pctValues[3],
    Other: pctValues[4],
  };

  return {
    todayCollectionPaise,
    monthRefundPaise,
    monthNetPaise: monthCollectionPaise - monthRefundPaise,
    monthCollectionPaise,
    totalOutstandingPaise,
    overdueAmountPaise,
    currentDueOnlyPaise,
    upcomingChargesPaise,
    totalCreditsPaise,
    totalDiscountsPaise,
    totalWaiversPaise,
    combinedConcessionsPaise: totalDiscountsPaise + totalWaiversPaise,
    overdueLateFeesPaise,
    pendingStudentCount,
    byMethod,
    methodPercentages,
    accounts,
  };
}
