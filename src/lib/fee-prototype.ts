import {
  type BillingSettings,
  type ConcessionRecord,
  type CorrectionRequest,
  type FeeCategory,
  type FeeCharge,
  type FeeRule,
  type LateFeePolicy,
  type MonthWaiver,
  type PaymentRecord,
  type RefundRecord,
} from "./fee-types";
import {
  getEffectiveBatchFee,
  type BatchRecord,
  type ClassProgram,
} from "./classes-types";
import { sortPaymentsNewestFirst } from "./fee-math";
import { PROTOTYPE_INSTITUTE } from "./student-prototype";
import type { StudentRecord } from "./student-types";

export const DEFAULT_FEE_CATEGORIES: FeeCategory[] = [
  { id: "tuition", name: "Monthly tuition", frequency: "monthly" },
  { id: "registration", name: "Registration fee", frequency: "one_time" },
  { id: "admission", name: "Admission fee", frequency: "one_time" },
  { id: "exam", name: "Examination / grading", frequency: "occasional" },
  { id: "transport", name: "Transport fee", frequency: "monthly" },
  { id: "sports_kit", name: "Sports kit", frequency: "one_time" },
];

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  cycle: "calendar_month",
  firstMonthMode: "pro_rata",
  freeLastNDays: 7,
  advanceDiscountMinMonths: 3,
  advanceDiscountBps: 500, // 5% preview on 3+ future months
};

// Late fee policy defaults OFF per product rule.
export const DEFAULT_LATE_FEE_POLICY: LateFeePolicy = {
  enabled: false,
  dueDay: 10,
  graceDays: 3,
  mode: "fixed",
  amountPaise: 10000, // ₹100 fixed
  maxCapPaise: 30000, // ₹300 cap
  applyOnPartialBalance: true,
};

export function createInitialFeeRules(
  classes: ClassProgram[],
  batches: BatchRecord[],
): FeeRule[] {
  const rules: FeeRule[] = [];
  for (const cls of classes) {
    if (cls.monthly_fee_paise !== undefined) {
      rules.push({
        id: `rule-cls-${cls.id}`,
        categoryId: "tuition",
        scope: "class",
        targetId: cls.id,
        amountPaise: cls.monthly_fee_paise,
        effectiveFrom: "2026-04-01",
        note: "Class default monthly fee",
        status: "active",
        createdBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: "2026-03-20T09:00:00Z",
      });
    }
  }
  for (const b of batches) {
    if (b.monthly_fee_paise !== undefined) {
      rules.push({
        id: `rule-bat-${b.id}`,
        categoryId: "tuition",
        scope: "batch",
        targetId: b.id,
        amountPaise: b.monthly_fee_paise,
        effectiveFrom: "2026-04-01",
        note: "Batch override monthly fee",
        status: "active",
        createdBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: "2026-03-22T09:00:00Z",
      });
    }
  }
  // One-time registration & sports kit defaults
  rules.push(
    {
      id: "rule-reg-default",
      categoryId: "registration",
      scope: "class",
      targetId: "cls-senior",
      amountPaise: 50000,
      effectiveFrom: "2026-04-01",
      note: "New player registration",
      status: "active",
      createdBy: PROTOTYPE_INSTITUTE.userName,
      createdAt: "2026-03-20T09:00:00Z",
    },
    {
      id: "rule-kit-default",
      categoryId: "sports_kit",
      scope: "class",
      targetId: "cls-senior",
      amountPaise: 120000,
      effectiveFrom: "2026-04-01",
      note: "Jersey, shorts & socks kit",
      status: "active",
      createdBy: PROTOTYPE_INSTITUTE.userName,
      createdAt: "2026-03-20T09:00:00Z",
    },
  );
  // Individual agreed student fee for Aarav Singh's sibling demo (Ananya ₹2,800/mo agreed vs ₹3,000 default)
  rules.push({
    id: "rule-stu-0002",
    categoryId: "tuition",
    scope: "student",
    targetId: "proto-stu-0002",
    amountPaise: 280000,
    effectiveFrom: "2026-04-01",
    note: "Individual agreed fee — morning slot",
    status: "active",
    createdBy: PROTOTYPE_INSTITUTE.userName,
    createdAt: "2026-04-04T09:00:00Z",
  });
  return rules;
}

export function createInitialFeeSeed(
  students: StudentRecord[],
  classes: ClassProgram[],
  batches: BatchRecord[],
  todayIso: string,
): {
  charges: FeeCharge[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  concessions: ConcessionRecord[];
  waivers: MonthWaiver[];
  correctionRequests: CorrectionRequest[];
  lastReceiptNumber: number;
  lastRefundNumber: number;
} {
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const activeStudents = students.filter((s) => s.active);

  const charges: FeeCharge[] = [];
  const payments: PaymentRecord[] = [];
  const waivers: MonthWaiver[] = [];
  const concessions: ConcessionRecord[] = [
    {
      id: "con-sibling-0002",
      studentId: "proto-stu-0002",
      categoryId: "tuition",
      kind: "percent",
      value: 1000, // 10%
      label: "Sibling discount (10%)",
      reason:
        "Shares guardian mobile with Aarav Singh (STU-0001). Pending Admin approval.",
      effectiveFrom: "2027-01-01",
      status: "pending_approval",
      source: "sibling_suggestion",
      createdAt: "2026-12-20T09:30:00Z",
    },
    {
      id: "con-scholar-0007",
      studentId: "proto-stu-0007",
      categoryId: "tuition",
      kind: "fixed",
      value: 50000, // ₹500/mo fixed concession
      label: "Merit player concession (₹500)",
      reason: "District-level academy scholarship for 2026–27 season.",
      effectiveFrom: "2026-04-01",
      expiresOn: "2027-03-31",
      status: "active",
      source: "manual",
      approvedBy: PROTOTYPE_INSTITUTE.userName,
      createdAt: "2026-04-12T08:00:00Z",
    },
  ];
  const refunds: RefundRecord[] = [
    {
      id: "rfd-seed-0001",
      refundNo: "RFD-2026-0001",
      studentId: "proto-stu-0004",
      refundedOn: "2026-12-18",
      amountPaise: 50000,
      method: "UPI",
      reference: "UPI-RFD-7821",
      reason: "Excess advance adjusted by parent request",
      approvedBy: PROTOTYPE_INSTITUTE.userName,
      createdAt: "2026-12-18T11:20:00Z",
    },
  ];

  let rcpSeq = 0;
  const nextRcp = () => {
    rcpSeq += 1;
    return `RCP-2026-${String(rcpSeq).padStart(4, "0")}`;
  };

  const makeSnap = (
    s: StudentRecord,
    prevDues: number,
    orig: number,
    disc: number,
    waiv: number,
    currAfter: number,
    upcomingAfter = 0,
    creditUsed = 0,
    creditAdded = 0,
    prevPaidSelected = 0,
    upcomingAllocated = 0,
  ) => {
    const b = batchMap.get(s.batch_id);
    const c = b ? classMap.get(b.class_id) : undefined;
    const netPayableBefore = Math.max(0, orig - disc - waiv - prevPaidSelected);
    return {
      instituteName: PROTOTYPE_INSTITUTE.name,
      instituteAddress: PROTOTYPE_INSTITUTE.address,
      institutePhone: PROTOTYPE_INSTITUTE.phone,
      instituteEmail: PROTOTYPE_INSTITUTE.email,
      instituteLogo: PROTOTYPE_INSTITUTE.logo,
      studentName: s.name,
      studentCode: s.student_id,
      guardianName: s.guardian_name,
      className: c?.name ?? "General",
      batchName: b?.name ?? "Main batch",
      previousDuesBeforePaise: prevDues,
      currentOutstandingBeforePaise:
        currAfter + netPayableBefore - upcomingAllocated,
      upcomingChargesBeforePaise: upcomingAfter + upcomingAllocated,
      previouslyPaidOnSelectedPaise: prevPaidSelected,
      originalChargesPaise: orig,
      discountsPaise: disc,
      waiversPaise: waiv,
      waiverPublicLabel: waiv > 0 ? "Approved fee waiver" : undefined,
      lateFeesPaise: 0,
      netPayableBeforePaise: netPayableBefore,
      creditUsedPaise: creditUsed,
      creditAddedPaise: creditAdded,
      advanceDiscountPaise: 0,
      currentOutstandingAfterPaise: currAfter,
      futureChargesAfterPaise: upcomingAfter,
      creditBalanceAfterPaise: creditAdded,
      balanceAfterPaise: Math.max(0, currAfter + upcomingAfter - creditAdded),
      showPoweredBy: true,
    };
  };

  activeStudents.forEach((s, idx) => {
    const batch = batchMap.get(s.batch_id);
    const cls = batch ? classMap.get(batch.class_id) : undefined;
    const baseFee = (batch && getEffectiveBatchFee(batch, cls)) ?? 300000;
    const isMerit = s.id === "proto-stu-0007";
    const disc = isMerit ? 50000 : 0;

    // Create Nov 2026, Dec 2026, and Jan 2027 (future) charges.
    const nov: FeeCharge = {
      id: `chg-${s.id}-2026-11`,
      studentId: s.id,
      categoryId: "tuition",
      categoryLabel: "Monthly tuition",
      periodMonth: "2026-11",
      description: "Nov 2026 Monthly tuition",
      dueDate: "2026-11-10",
      originalPaise: baseFee,
      discountPaise: disc,
      waiverPaise: 0,
      lateFeeWaivedPaise: 0,
      discountNote: isMerit ? "Merit player concession" : undefined,
    };
    // Give a few unpaid students a late-month Dec due date so "Current due" and "Overdue" are clearly distinct!
    const lateMonthDec = idx > 6 && idx % 3 === 0;
    const dec: FeeCharge = {
      id: `chg-${s.id}-2026-12`,
      studentId: s.id,
      categoryId: "tuition",
      categoryLabel: "Monthly tuition",
      periodMonth: "2026-12",
      description: "Dec 2026 Monthly tuition",
      dueDate: lateMonthDec ? "2026-12-30" : "2026-12-10",
      originalPaise: baseFee,
      discountPaise: disc,
      waiverPaise: 0,
      lateFeeWaivedPaise: 0,
      discountNote: isMerit ? "Merit player concession" : undefined,
    };
    const jan: FeeCharge = {
      id: `chg-${s.id}-2027-01`,
      studentId: s.id,
      categoryId: "tuition",
      categoryLabel: "Monthly tuition",
      periodMonth: "2027-01",
      description: "Jan 2027 Monthly tuition",
      dueDate: "2027-01-10",
      originalPaise: baseFee,
      discountPaise: disc,
      waiverPaise: 0,
      lateFeeWaivedPaise: 0,
      discountNote: isMerit ? "Merit player concession" : undefined,
      isFuture: true,
    };

    // Diya Nair (STU-0006): Full medical leave waiver for Nov 2026!
    if (s.id === "proto-stu-0006") {
      nov.waiverPaise = nov.originalPaise;
      nov.waiverNote = "Medical leave (sprained ankle)";
      waivers.push({
        id: "wav-seed-0006",
        chargeId: nov.id,
        studentId: s.id,
        periodMonth: "2026-11",
        kind: "full",
        amountPaise: nov.originalPaise,
        reasonCode: "medical_leave",
        reasonNote: "Doctor certificate sighted",
        approvedBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: "2026-11-12T10:00:00Z",
      });
    }

    // Rohan Verma (STU-0003): extra overdue Oct 2026 tuition (60+ days past due!)
    if (s.id === "proto-stu-0003") {
      charges.push({
        id: `chg-${s.id}-2026-10`,
        studentId: s.id,
        categoryId: "tuition",
        categoryLabel: "Monthly tuition",
        periodMonth: "2026-10",
        description: "Oct 2026 Monthly tuition",
        dueDate: "2026-10-10",
        originalPaise: baseFee,
        discountPaise: 0,
        waiverPaise: 0,
        lateFeeWaivedPaise: 0,
      });
    }

    // Sports kit add-on for Aarav Singh (paid in Dec)
    if (s.id === "proto-stu-0001") {
      charges.push({
        id: `chg-${s.id}-kit`,
        studentId: s.id,
        categoryId: "sports_kit",
        categoryLabel: "Sports kit",
        periodMonth: "2026-11",
        description: "2026–27 Training jersey kit",
        dueDate: "2026-11-10",
        originalPaise: 120000,
        discountPaise: 0,
        waiverPaise: 0,
        lateFeeWaivedPaise: 0,
      });
    }

    charges.push(nov, dec, jan);

    // Seed payments by scenario so dashboard/pending/receipts feel alive immediately
    if (s.id === "proto-stu-0001") {
      // Aarav: Nov tuition + kit paid, Dec partially paid (₹2,500 of ₹4,000 -> ₹1,500 due)
      payments.push({
        id: `pay-seed-0001a`,
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: "2026-11-08",
        paidAtIso: "2026-11-08T10:30:00Z",
        totalReceivedPaise: baseFee + 120000,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: nov.id,
            periodMonth: "2026-11",
            description: nov.description,
            categoryLabel: nov.categoryLabel,
            amountPaise: baseFee,
          },
          {
            chargeId: `chg-${s.id}-kit`,
            periodMonth: "2026-11",
            description: "2026–27 Training jersey kit",
            categoryLabel: "Sports kit",
            amountPaise: 120000,
          },
        ],
        splits: [
          { method: "UPI", amountPaise: baseFee, reference: "UPI-4092817265" },
          { method: "Cash", amountPaise: 120000 },
        ],
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: "seed-1a",
        snapshot: makeSnap(s, 0, baseFee + 120000, 0, 0, 0, baseFee),
      });
      payments.push({
        id: `pay-seed-0001b`,
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: "2026-12-26",
        paidAtIso: "2026-12-26T05:15:00Z",
        totalReceivedPaise: 250000,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: 250000,
          },
        ],
        splits: [
          { method: "UPI", amountPaise: 250000, reference: "UPI-8821904412" },
        ],
        note: "Balance ₹1,500 promised next week",
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: "seed-1b",
        snapshot: makeSnap(s, 0, baseFee, 0, 0, baseFee - 250000, baseFee),
      });
    } else if (s.id === "proto-stu-0003") {
      // Rohan Verma: intentionally ZERO payments -> Oct + Nov + Dec overdue!
    } else if (s.id === "proto-stu-0004") {
      // Pranav Kumar: Nov + Dec + Jan (future) paid + ₹2,000 credit added (−₹500 refunded = ₹1,500 credit left!)
      payments.push({
        id: "pay-seed-0004",
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: "2026-12-03",
        paidAtIso: "2026-12-03T06:45:00Z",
        totalReceivedPaise: baseFee * 3 + 200000,
        creditUsedPaise: 0,
        creditAddedPaise: 200000,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: nov.id,
            periodMonth: "2026-11",
            description: nov.description,
            categoryLabel: nov.categoryLabel,
            amountPaise: baseFee,
          },
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: baseFee,
          },
          {
            chargeId: jan.id,
            periodMonth: "2027-01",
            description: jan.description,
            categoryLabel: jan.categoryLabel,
            amountPaise: baseFee,
            isFuture: true,
          },
        ],
        splits: [
          {
            method: "Bank Transfer",
            amountPaise: baseFee * 3 + 200000,
            reference: "NEFT-261203091",
          },
        ],
        note: "Paid Jan advance + ₹2,000 wallet credit",
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: "seed-4",
        snapshot: makeSnap(
          s,
          baseFee,
          baseFee * 3,
          0,
          0,
          0,
          0,
          0,
          200000,
          0,
          baseFee,
        ),
      });
    } else if (s.id === "proto-stu-0005") {
      // Aditya Sharma: cancelled receipt + replacement receipt (never reuses receipt number!)
      const badRcp = nextRcp();
      const goodRcp = nextRcp();
      payments.push({
        id: "pay-seed-0005-bad",
        receiptNo: badRcp,
        studentId: s.id,
        paidOn: "2026-12-05",
        paidAtIso: "2026-12-05T08:00:00Z",
        totalReceivedPaise: baseFee,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: baseFee,
          },
        ],
        splits: [{ method: "Cash", amountPaise: baseFee }],
        collectedBy: "Accountant",
        status: "cancelled",
        idempotencyKey: "seed-5-bad",
        replacedByPaymentId: "pay-seed-0005-good",
        reversalReason: "Recorded as Cash by mistake; paid via UPI.",
        reversedBy: "Neha Kapoor",
        reversedAt: "2026-12-06T09:15:00Z",
        snapshot: makeSnap(s, baseFee, baseFee, 0, 0, baseFee, baseFee),
      });
      payments.push({
        id: "pay-seed-0005-good",
        receiptNo: goodRcp,
        studentId: s.id,
        paidOn: "2026-12-06",
        paidAtIso: "2026-12-06T09:20:00Z",
        totalReceivedPaise: baseFee * 2,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: nov.id,
            periodMonth: "2026-11",
            description: nov.description,
            categoryLabel: nov.categoryLabel,
            amountPaise: baseFee,
          },
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: baseFee,
          },
        ],
        splits: [
          {
            method: "UPI",
            amountPaise: baseFee * 2,
            reference: "UPI-5523109845",
          },
        ],
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: "seed-5-good",
        replacesPaymentId: "pay-seed-0005-bad",
        snapshot: makeSnap(s, baseFee, baseFee * 2, 0, 0, 0, baseFee),
      });
    } else if (s.id === "proto-stu-0006") {
      // Diya Nair: Nov waived, Dec paid (has pending correction request from Accountant)
      payments.push({
        id: "pay-seed-0006",
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: "2026-12-09",
        paidAtIso: "2026-12-09T11:10:00Z",
        totalReceivedPaise: baseFee,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: baseFee,
          },
        ],
        splits: [
          { method: "Cheque", amountPaise: baseFee, reference: "CHQ-441092" },
        ],
        collectedBy: "Accountant",
        status: "completed",
        idempotencyKey: "seed-6",
        snapshot: makeSnap(s, 0, baseFee, 0, 0, 0, baseFee),
      });
    } else if (idx % 4 === 0) {
      // Unpaid Dec + Nov overdue (gives realistic Pending Fees list)
    } else if (idx % 3 === 0) {
      // Nov paid, Dec unpaid
      payments.push({
        id: `pay-seed-${s.id}-nov`,
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: "2026-11-09",
        paidAtIso: "2026-11-09T07:30:00Z",
        totalReceivedPaise: baseFee - disc,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: nov.id,
            periodMonth: "2026-11",
            description: nov.description,
            categoryLabel: nov.categoryLabel,
            amountPaise: baseFee - disc,
          },
        ],
        splits: [{ method: "Cash", amountPaise: baseFee - disc }],
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: `seed-${s.id}-nov`,
        snapshot: makeSnap(s, 0, baseFee, disc, 0, 0, baseFee - disc),
      });
    } else {
      // Both Nov & Dec paid (several paid today so Today's Collection KPI looks lively!)
      const paidToday = idx <= 12;
      const method =
        idx % 2 === 0 ? "UPI" : idx % 5 === 0 ? "Bank Transfer" : "Cash";
      payments.push({
        id: `pay-seed-${s.id}`,
        receiptNo: nextRcp(),
        studentId: s.id,
        paidOn: paidToday ? todayIso : "2026-12-08",
        paidAtIso: paidToday ? `${todayIso}T04:40:00Z` : "2026-12-08T08:15:00Z",
        totalReceivedPaise: (baseFee - disc) * 2,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: nov.id,
            periodMonth: "2026-11",
            description: nov.description,
            categoryLabel: nov.categoryLabel,
            amountPaise: baseFee - disc,
          },
          {
            chargeId: dec.id,
            periodMonth: "2026-12",
            description: dec.description,
            categoryLabel: dec.categoryLabel,
            amountPaise: baseFee - disc,
          },
        ],
        splits: [
          {
            method,
            amountPaise: (baseFee - disc) * 2,
            reference:
              method === "UPI"
                ? `UPI-77${idx}10234`
                : method === "Bank Transfer"
                  ? `IMPS-${idx}0098`
                  : undefined,
          },
        ],
        collectedBy: "Neha Kapoor",
        status: "completed",
        idempotencyKey: `seed-${s.id}`,
        snapshot: makeSnap(
          s,
          baseFee - disc,
          baseFee * 2,
          disc * 2,
          0,
          0,
          baseFee - disc,
        ),
      });
    }
  });

  const correctionRequests: CorrectionRequest[] = [
    {
      id: "corr-seed-0001",
      paymentId: "pay-seed-0006",
      receiptNo:
        payments.find((p) => p.id === "pay-seed-0006")?.receiptNo ??
        "RCP-2026-0007",
      studentId: "proto-stu-0006",
      requestedBy: "Accountant",
      requestedAt: "2026-12-22T10:15:00Z",
      reason:
        "Cheque #441092 returned — parent wants to reissue payment by UPI.",
      status: "pending",
    },
  ];

  return {
    charges,
    payments: sortPaymentsNewestFirst(payments),
    refunds,
    concessions,
    waivers,
    correctionRequests,
    lastReceiptNumber: rcpSeq,
    lastRefundNumber: 1,
  };
}
