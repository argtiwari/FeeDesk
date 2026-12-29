export type FeeCategoryId =
  | "tuition"
  | "registration"
  | "admission"
  | "exam"
  | "transport"
  | "sports_kit"
  | string;

export type FeeCategory = {
  id: FeeCategoryId;
  name: string;
  frequency: "monthly" | "one_time" | "occasional";
  isCustom?: boolean;
};

export type BillingCycle = "calendar_month" | "anniversary";
export type FirstMonthMode = "full" | "pro_rata" | "next_month";

export type BillingSettings = {
  cycle: BillingCycle;
  firstMonthMode: FirstMonthMode;
  // Last N calendar days of a month are free; monthly billing starts on the 1st of next month.
  freeLastNDays: number;
  // Optional advance payment discount preview (basis points: 500 = 5%).
  advanceDiscountMinMonths: number;
  advanceDiscountBps: number;
};

// Effective-dated fee rule (class default, batch override, or individual agreement).
export type FeeRuleScope = "class" | "batch" | "student";

export type FeeRule = {
  id: string;
  categoryId: FeeCategoryId;
  scope: FeeRuleScope;
  targetId: string; // class_id, batch_id, or student_id
  amountPaise: number;
  effectiveFrom: string; // YYYY-MM-DD (Asia/Kolkata)
  note?: string;
  status: "active" | "retired";
  retiredOn?: string; // YYYY-MM-DD when prospectively retired
  createdBy: string;
  createdAt: string;
};

export type ConcessionKind = "fixed" | "percent" | "full_scholarship";

export type ConcessionRecord = {
  id: string;
  studentId: string;
  categoryId: FeeCategoryId | "all";
  kind: ConcessionKind;
  // Paise for "fixed"; basis points (0..10000, e.g., 1000 = 10%) for "percent"; ignored for full_scholarship.
  value: number;
  label: string;
  reason: string;
  effectiveFrom: string; // YYYY-MM-DD
  expiresOn?: string; // Optional YYYY-MM-DD for temporary concession
  status: "active" | "expired" | "pending_approval";
  source: "manual" | "sibling_suggestion" | "agreement";
  approvedBy?: string;
  createdAt: string;
};

export type WaiverReasonCode =
  "approved_absence" | "medical_leave" | "financial_hardship" | "custom";

export const WAIVER_REASON_LABELS: Record<WaiverReasonCode, string> = {
  approved_absence: "Approved absence",
  medical_leave: "Medical leave",
  financial_hardship: "Financial hardship",
  custom: "Custom reason",
};

export type MonthWaiver = {
  id: string;
  chargeId: string;
  studentId: string;
  periodMonth: string; // YYYY-MM
  kind: "full" | "partial";
  amountPaise: number; // Integer paise waived on that charge
  reasonCode: WaiverReasonCode;
  reasonNote: string;
  approvedBy: string;
  createdAt: string;
};

export type LateFeePolicy = {
  enabled: boolean; // Default OFF
  dueDay: number; // 1..28
  graceDays: number; // >= 0
  mode: "fixed" | "daily";
  amountPaise: number; // Fixed fee or daily rate in paise
  maxCapPaise: number; // 0 = no cap? Prefer explicit positive cap when enabled.
  applyOnPartialBalance: boolean; // If false, applies only when zero paid.
};

export type LateFeeWaiver = {
  assessedLatePaise: number;
  id: string;
  chargeId: string;
  amountPaise: number;
  reason: string;
  waivedBy: string;
  createdAt: string;
};

// Charge ledger line (immutable original amount; adjustments tracked separately).
export type FeeCharge = {
  id: string;
  studentId: string;
  categoryId: FeeCategoryId;
  categoryLabel: string;
  periodMonth: string; // YYYY-MM (for one-time fees, the month charged)
  description: string;
  dueDate: string; // YYYY-MM-DD (Asia/Kolkata)
  originalPaise: number;
  discountPaise: number; // From concession / advance discount
  waiverPaise: number; // From approved month waivers (no fee freeze module)
  lateFeeWaivers?: LateFeeWaiver[];
  discountNote?: string;
  waiverNote?: string;
  isFuture?: boolean;
};

export type PaymentMethod =
  "Cash" | "UPI" | "Bank Transfer" | "Cheque" | "Other";

export const PAYMENT_METHODS: PaymentMethod[] = [
  "Cash",
  "UPI",
  "Bank Transfer",
  "Cheque",
  "Other",
];

export type PaymentSplit = {
  method: PaymentMethod;
  amountPaise: number;
  reference?: string;
};

export type PaymentAllocation = {
  advanceDiscountPaise?: number;
  assessedLatePaise?: number;
  chargeId: string;
  periodMonth: string;
  description: string;
  categoryLabel: string;
  amountPaise: number;
  isFuture?: boolean;
};

export type ReceiptFormat = "a4" | "a4_dual" | "a5" | "thermal80";

// Immutable snapshot captured when payment is issued so reprints never drift.
export type ReceiptSnapshot = {
  instituteName: string;
  instituteAddress: string;
  institutePhone: string;
  instituteEmail: string;
  instituteLogo: string;
  studentName: string;
  studentCode: string;
  guardianName: string;
  className: string;
  batchName: string;
  previousDuesBeforePaise: number;
  currentOutstandingBeforePaise: number;
  upcomingChargesBeforePaise: number;
  previouslyPaidOnSelectedPaise: number;
  originalChargesPaise: number;
  discountsPaise: number;
  waiversPaise: number;
  waiverPublicLabel?: string; // Parent-safe label (never medical/hardship details)
  lateFeesPaise: number;
  netPayableBeforePaise: number;
  creditUsedPaise: number;
  creditAddedPaise: number;
  advanceDiscountPaise: number;
  currentOutstandingAfterPaise: number;
  futureChargesAfterPaise: number;
  creditBalanceAfterPaise: number;
  balanceAfterPaise: number; // Net ledger balance after payment (incl. upcoming, minus credit)
  showPoweredBy: boolean;
};

export type PaymentRecord = {
  id: string;
  receiptNo: string; // Unique, never reused even if cancelled
  studentId: string;
  paidOn: string; // YYYY-MM-DD (Asia/Kolkata)
  paidAtIso: string; // UTC ISO timestamp for exact IST time display
  totalReceivedPaise: number; // Sum of splits (fresh money)
  creditUsedPaise: number; // Existing unallocated credit applied
  creditAddedPaise: number; // Overpayment moved into unallocated credit
  advanceDiscountPaise: number;
  allocations: PaymentAllocation[];
  splits: PaymentSplit[];
  note?: string;
  collectedBy: string;
  status: "completed" | "cancelled";
  idempotencyKey: string;
  replacesPaymentId?: string;
  replacedByPaymentId?: string;
  reversalReason?: string;
  reversedBy?: string;
  reversedAt?: string;
  snapshot: ReceiptSnapshot;
};

export type RefundRecord = {
  id: string;
  refundNo: string;
  studentId: string;
  refundedOn: string; // YYYY-MM-DD (Asia/Kolkata)
  amountPaise: number;
  method: PaymentMethod;
  reference?: string;
  reason: string;
  approvedBy: string;
  createdAt: string;
};

export type CorrectionRequest = {
  id: string;
  paymentId: string;
  receiptNo: string;
  studentId: string;
  requestedBy: string;
  requestedAt: string;
  reason: string;
  status: "pending" | "approved_reversed" | "rejected";
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionNote?: string;
};

export type StatementRow = {
  id: string;
  date: string; // YYYY-MM-DD
  kind:
    | "opening"
    | "charge"
    | "discount"
    | "waiver"
    | "late_fee"
    | "payment"
    | "credit_applied"
    | "refund"
    | "reversal"
    | "closing";
  label: string;
  ref?: string;
  debitPaise: number; // Increases balance due
  creditPaise: number; // Decreases balance due
  runningBalancePaise: number; // Positive = owes, Negative = advance/credit
};

export type DerivedCharge = FeeCharge & {
  paidPaise: number; // Sum of active (non-cancelled) allocations
  lateFeeGrossPaise: number;
  lateFeeNetPaise: number; // gross - waived
  netDueBeforeLatePaise: number; // max(0, original - discount - waiver)
  totalChargeablePaise: number; // netDueBeforeLate + lateFeeNet
  balancePaise: number; // max(0, totalChargeable - paid)
  status: "paid" | "partial" | "unpaid" | "waived" | "future";
  isOverdue: boolean;
  daysPastDue: number;
};

export type StudentAccountSummary = {
  studentId: string;
  charges: DerivedCharge[];
  previousDuesPaise: number; // Overdue unpaid balances from prior periods
  currentFeesPaise: number; // Current month unpaid balances (not overdue yet)
  futureChargesPaise: number; // Future period balances
  totalOriginalPaise: number;
  totalDiscountsPaise: number;
  totalWaiversPaise: number;
  totalLateFeesPaise: number;
  totalPaidAllocatedPaise: number;
  creditBalancePaise: number; // Unallocated refundable credit
  creditShortfallPaise: number; // >0 only if corrupted/over-consumed credit occurred
  futureAllocatedPaidPaise: number; // Already paid toward future months (distinct from credit!)
  totalOutstandingPaise: number; // Sum of all unpaid balances (prev + current + future)
  netLedgerBalancePaise: number; // totalOutstandingPaise - creditBalancePaise (positive=owes, negative=net credit)
  overdueAmountPaise: number; // Strictly overdue unpaid balances
  totalPayableNowPaise: number; // max(0, overdue + current - creditBalance)
  oldestDueDays: number;
};
