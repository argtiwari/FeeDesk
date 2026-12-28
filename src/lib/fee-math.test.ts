import {
  prepareCollection,
  waivablePrincipal,
  applyConcession,
  tuitionForDate,
} from "./fee-collection";
import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  allocatePaymentOldestFirst,
  buildStudentStatement,
  calculateAdvanceDiscountPaise,
  calculateConcessionPaise,
  calculateFirstMonthCharge,
  calculateLateFeePaise,
  canReversePayment,
  computeFeeDashboardTotals,
  computeRoundedPercentages,
  daysInMonth,
  deriveStudentAccount,
  recordLateFeeWaiver,
  findRecentDuplicatePayment,
  formatISTDate,
  formatMoneyINR,
  hasOverlappingConcession,
  isDuplicatePaymentSubmission,
  parseMoneyRupees,
  parsePercentToBps,
  sortPaymentsNewestFirst,
  validateManualAllocations,
  validateSplitPayment,
} from "./fee-math";
import type {
  ConcessionRecord,
  FeeCharge,
  LateFeePolicy,
  PaymentRecord,
  RefundRecord,
} from "./fee-types";

const lateOff: LateFeePolicy = {
  enabled: false,
  dueDay: 10,
  graceDays: 3,
  mode: "fixed",
  amountPaise: 10000,
  maxCapPaise: 30000,
  applyOnPartialBalance: true,
};

const baseSnapshot = {
  instituteName: "Test Academy",
  instituteAddress: "Noida",
  institutePhone: "98100 00000",
  instituteEmail: "a@b.example",
  instituteLogo: "/academy.svg",
  studentName: "Aarav Singh",
  studentCode: "STU-0001",
  guardianName: "Rakesh Singh",
  className: "Senior Youth",
  batchName: "U-16 Boys",
  previousDuesBeforePaise: 0,
  currentOutstandingBeforePaise: 100000,
  upcomingChargesBeforePaise: 0,
  previouslyPaidOnSelectedPaise: 0,
  originalChargesPaise: 100000,
  discountsPaise: 0,
  waiversPaise: 0,
  lateFeesPaise: 0,
  netPayableBeforePaise: 100000,
  creditUsedPaise: 0,
  creditAddedPaise: 0,
  advanceDiscountPaise: 0,
  currentOutstandingAfterPaise: 0,
  futureChargesAfterPaise: 0,
  creditBalanceAfterPaise: 0,
  balanceAfterPaise: 0,
  showPoweredBy: true,
};

describe("fee-math (integer paise engine)", () => {
  it("parses and formats INR strictly without floating point drift", () => {
    expect(parseMoneyRupees("1,250.50")).toEqual({ ok: true, value: 125050 });
    expect(parseMoneyRupees("₹300")).toEqual({ ok: true, value: 30000 });
    expect(parseMoneyRupees("12.345").ok).toBe(false);
    expect(formatMoneyINR(125050)).toBe("₹1,250.50");
    expect(formatMoneyINR(-40000)).toBe("−₹400");
    expect(parsePercentToBps("12.5")).toEqual({ ok: true, value: 1250 });
    expect(parsePercentToBps("101").ok).toBe(false);
  });

  it("handles month-end clamping and leap years", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonthsClamped("2026-03-31", 1)).toBe("2026-04-30");
  });

  it("calculates free last N days rule (exact ₹300 + ₹500 on 27 Dec example)", () => {
    const res = calculateFirstMonthCharge("2026-12-27", 30000, 50000, {
      firstMonthMode: "pro_rata",
      freeLastNDays: 7,
    });
    expect(res.appliedRule).toBe("free_last_n_days");
    expect(res.firstMonthTuitionPaise).toBe(0);
    expect(res.totalDueOnJoiningPaise).toBe(50000);
    expect(res.monthlyStartsOn).toBe("2027-01-01");
  });

  it("calculates pro-rata first month with deterministic half-up rounding", () => {
    // 100000 paise * 10/30 = 33333.33 -> 33333; * 20/30 = 66666.66 -> 66667
    const apr = calculateFirstMonthCharge("2026-04-21", 100000, 0, {
      firstMonthMode: "pro_rata",
      freeLastNDays: 0,
    });
    expect(apr.billableDays).toBe(10);
    expect(apr.firstMonthTuitionPaise).toBe(33333);

    const febLeap = calculateFirstMonthCharge("2024-02-20", 290000, 0, {
      firstMonthMode: "pro_rata",
      freeLastNDays: 0,
    });
    expect(febLeap.totalDaysInMonth).toBe(29);
    expect(febLeap.billableDays).toBe(10);
    expect(febLeap.firstMonthTuitionPaise).toBe(100000);
  });

  it("supports oldest-dues-first partial allocation (exact Jan/Feb ₹1,400 example)", () => {
    const charges: FeeCharge[] = [
      {
        id: "c-jan",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2027-01",
        description: "Jan 2027 Tuition",
        dueDate: "2027-01-10",
        originalPaise: 100000,
        discountPaise: 0,
        waiverPaise: 0,
      },
      {
        id: "c-feb",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2027-02",
        description: "Feb 2027 Tuition",
        dueDate: "2027-02-10",
        originalPaise: 100000,
        discountPaise: 0,
        waiverPaise: 0,
      },
    ];
    const janPay: PaymentRecord = {
      id: "p1",
      receiptNo: "RCP-1",
      studentId: "s1",
      paidOn: "2027-01-12",
      paidAtIso: "2027-01-12T06:00:00Z",
      totalReceivedPaise: 60000,
      creditUsedPaise: 0,
      creditAddedPaise: 0,
      advanceDiscountPaise: 0,
      allocations: [
        {
          chargeId: "c-jan",
          periodMonth: "2027-01",
          description: "Jan 2027 Tuition",
          categoryLabel: "Tuition",
          amountPaise: 60000,
        },
      ],
      splits: [{ method: "Cash", amountPaise: 60000 }],
      collectedBy: "Neha",
      status: "completed",
      idempotencyKey: "k1",
      snapshot: baseSnapshot,
    };

    const beforeFeb = computeFeeDashboardTotals(
      ["s1"],
      charges,
      [janPay],
      [],
      "2027-02-12",
      lateOff,
    );
    expect(beforeFeb.totalOutstandingPaise).toBe(140000);

    const febAlloc = allocatePaymentOldestFirst(
      beforeFeb.accounts[0].charges,
      100000,
    );
    expect(febAlloc.creditAddedPaise).toBe(0);
    expect(febAlloc.allocations).toHaveLength(2);
    expect(febAlloc.allocations[0]).toMatchObject({
      chargeId: "c-jan",
      amountPaise: 40000,
    });
    expect(febAlloc.allocations[1]).toMatchObject({
      chargeId: "c-feb",
      amountPaise: 60000,
    });
  });

  it("handles manual allocation, overpayment credit, and split payments", () => {
    const res = allocatePaymentOldestFirst(
      [
        {
          id: "c1",
          studentId: "s1",
          categoryId: "tuition",
          categoryLabel: "Tuition",
          periodMonth: "2026-12",
          description: "Dec Tuition",
          dueDate: "2026-12-10",
          originalPaise: 50000,
          discountPaise: 0,
          waiverPaise: 0,
          paidPaise: 0,
          lateFeeGrossPaise: 0,
          lateFeeNetPaise: 0,
          netDueBeforeLatePaise: 50000,
          totalChargeablePaise: 50000,
          balancePaise: 50000,
          status: "unpaid",
          isOverdue: true,
          daysPastDue: 10,
        },
      ],
      80000,
    );
    expect(res.allocations[0].amountPaise).toBe(50000);
    expect(res.creditAddedPaise).toBe(30000);

    const splitOk = validateSplitPayment([
      { method: "Cash", amountPaise: 30000 },
      { method: "UPI", amountPaise: 50000, reference: "UPI123" },
    ]);
    expect(splitOk).toEqual({ ok: true, totalPaise: 80000 });
    expect(validateSplitPayment([{ method: "Cash", amountPaise: 0 }]).ok).toBe(
      false,
    );

    const badManual = validateManualAllocations(
      [
        {
          id: "c1",
          studentId: "s1",
          categoryId: "tuition",
          categoryLabel: "Tuition",
          periodMonth: "2026-12",
          description: "Dec Tuition",
          dueDate: "2026-12-10",
          originalPaise: 50000,
          discountPaise: 0,
          waiverPaise: 0,
          paidPaise: 0,
          lateFeeGrossPaise: 0,
          lateFeeNetPaise: 0,
          netDueBeforeLatePaise: 50000,
          totalChargeablePaise: 50000,
          balancePaise: 50000,
          status: "unpaid",
          isOverdue: true,
          daysPastDue: 10,
        },
      ],
      { c1: 60000 },
      60000,
    );
    expect(badManual.ok).toBe(false);
  });

  it("handles concessions, overlap prevention, advance discount, and late fees", () => {
    expect(
      calculateConcessionPaise(100000, { kind: "percent", value: 1500 }),
    ).toBe(15000);
    expect(
      calculateConcessionPaise(50000, { kind: "fixed", value: 99999 }),
    ).toBe(50000);
    expect(
      calculateConcessionPaise(50000, { kind: "full_scholarship", value: 0 }),
    ).toBe(50000);
    expect(
      calculateAdvanceDiscountPaise(3, 300000, {
        advanceDiscountMinMonths: 3,
        advanceDiscountBps: 500,
      }),
    ).toBe(15000);

    const existing: ConcessionRecord[] = [
      {
        id: "con1",
        studentId: "s1",
        categoryId: "tuition",
        kind: "percent",
        value: 1000,
        label: "Sibling",
        reason: "Sibling",
        effectiveFrom: "2026-04-01",
        status: "active",
        source: "sibling_suggestion",
        createdAt: "2026-04-01",
      },
    ];
    expect(
      hasOverlappingConcession(existing, {
        studentId: "s1",
        categoryId: "all",
        effectiveFrom: "2026-06-01",
      }),
    ).toBeTruthy();

    const lateOn: LateFeePolicy = {
      enabled: true,
      dueDay: 10,
      graceDays: 3,
      mode: "daily",
      amountPaise: 2000, // ₹20/day
      maxCapPaise: 10000, // ₹100 cap
      applyOnPartialBalance: true,
    };
    // Due 10 Dec, today 20 Dec -> 10 days late, minus 3 grace = 7 * ₹20 = ₹140 -> capped at ₹100!
    expect(
      calculateLateFeePaise(
        {
          originalPaise: 100000,
          discountPaise: 0,
          waiverPaise: 0,
          dueDate: "2026-12-10",
        },
        0,
        "2026-12-20",
        lateOn,
      ).grossPaise,
    ).toBe(10000);
    // Fully waived month -> ZERO late fee!
    expect(
      calculateLateFeePaise(
        {
          originalPaise: 100000,
          discountPaise: 0,
          waiverPaise: 100000,
          dueDate: "2026-12-10",
        },
        0,
        "2026-12-20",
        lateOn,
      ).grossPaise,
    ).toBe(0);
    // Default OFF -> ZERO late fee!
    expect(
      calculateLateFeePaise(
        {
          originalPaise: 100000,
          discountPaise: 0,
          waiverPaise: 0,
          dueDate: "2026-12-10",
        },
        0,
        "2026-12-20",
        lateOff,
      ).grossPaise,
    ).toBe(0);
  });

  it("reconciles statement opening/closing balance across payment, reversal, and refund", () => {
    const charges: FeeCharge[] = [
      {
        id: "c1",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-11",
        description: "Nov Tuition",
        dueDate: "2026-11-10",
        originalPaise: 100000,
        discountPaise: 10000,
        waiverPaise: 0,
      },
      {
        id: "c2",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-12",
        description: "Dec Tuition",
        dueDate: "2026-12-10",
        originalPaise: 100000,
        discountPaise: 0,
        waiverPaise: 20000,
      },
    ];
    const payments: PaymentRecord[] = [
      {
        id: "p-cancelled",
        receiptNo: "RCP-001",
        studentId: "s1",
        paidOn: "2026-12-05",
        paidAtIso: "2026-12-05T05:00:00Z",
        totalReceivedPaise: 100000,
        creditUsedPaise: 0,
        creditAddedPaise: 0,
        advanceDiscountPaise: 0,
        allocations: [],
        splits: [{ method: "UPI", amountPaise: 100000 }],
        collectedBy: "Neha",
        status: "cancelled",
        idempotencyKey: "k-old",
        reversalReason: "Wrong student",
        reversedAt: "2026-12-06T05:00:00Z",
        snapshot: baseSnapshot,
      },
      {
        id: "p-live",
        receiptNo: "RCP-002",
        studentId: "s1",
        paidOn: "2026-12-12",
        paidAtIso: "2026-12-12T05:00:00Z",
        totalReceivedPaise: 120000,
        creditUsedPaise: 0,
        creditAddedPaise: 30000,
        advanceDiscountPaise: 0,
        allocations: [
          {
            chargeId: "c1",
            periodMonth: "2026-11",
            description: "Nov Tuition",
            categoryLabel: "Tuition",
            amountPaise: 90000,
          },
        ],
        splits: [{ method: "Cash", amountPaise: 120000 }],
        collectedBy: "Neha",
        status: "completed",
        idempotencyKey: "k-live",
        snapshot: baseSnapshot,
      },
    ];
    const refunds: RefundRecord[] = [
      {
        id: "r1",
        refundNo: "RFD-001",
        studentId: "s1",
        refundedOn: "2026-12-15",
        amountPaise: 10000,
        method: "UPI",
        reason: "Excess credit",
        approvedBy: "Neha",
        createdAt: "2026-12-15T05:00:00Z",
      },
    ];

    expect(isDuplicatePaymentSubmission(payments, "k-live")).toBe(true);
    expect(isDuplicatePaymentSubmission(payments, "k-new")).toBe(false);

    const stmt = buildStudentStatement(
      "s1",
      "2026-12-01",
      "2026-12-31",
      charges,
      payments,
      refunds,
      "2026-12-26",
      lateOff,
    );
    // Opening (Nov net due): 100000 - 10000 = 90000
    expect(stmt.openingBalancePaise).toBe(90000);
    // Dec: +100000 - 20000 (waiver) - 100000 (cancelled) + 100000 (reversal) - 120000 (live pay) + 10000 (refund)
    // Closing = 90000 + 80000 - 120000 + 10000 = 60000 (₹800 Dec due - ₹200 remaining credit)
    expect(stmt.closingBalancePaise).toBe(60000);
  });

  it("reconciles exact Aarav Singh fixture (Dec ₹4,000, prev ₹2,500, new ₹1,500, upcoming Jan ₹4,000)", () => {
    const charges: FeeCharge[] = [
      {
        id: "dec",
        studentId: "aarav",
        categoryId: "tuition",
        categoryLabel: "Monthly tuition",
        periodMonth: "2026-12",
        description: "Dec 2026 Monthly tuition",
        dueDate: "2026-12-10",
        originalPaise: 400000,
        discountPaise: 0,
        waiverPaise: 0,
      },
      {
        id: "jan",
        studentId: "aarav",
        categoryId: "tuition",
        categoryLabel: "Monthly tuition",
        periodMonth: "2027-01",
        description: "Jan 2027 Monthly tuition",
        dueDate: "2027-01-10",
        originalPaise: 400000,
        discountPaise: 0,
        waiverPaise: 0,
        isFuture: true,
      },
    ];
    const prevPay: PaymentRecord = {
      id: "p-prev",
      receiptNo: "RCP-2026-0002",
      studentId: "aarav",
      paidOn: "2026-12-26",
      paidAtIso: "2026-12-26T05:15:00Z",
      totalReceivedPaise: 250000,
      creditUsedPaise: 0,
      creditAddedPaise: 0,
      advanceDiscountPaise: 0,
      allocations: [
        {
          chargeId: "dec",
          periodMonth: "2026-12",
          description: "Dec 2026 Monthly tuition",
          categoryLabel: "Monthly tuition",
          amountPaise: 250000,
        },
      ],
      splits: [{ method: "UPI", amountPaise: 250000 }],
      collectedBy: "Neha Kapoor",
      status: "completed",
      idempotencyKey: "prev",
      snapshot: baseSnapshot,
    };
    const newPay: PaymentRecord = {
      id: "p-new",
      receiptNo: "RCP-2026-0028",
      studentId: "aarav",
      paidOn: "2026-12-28",
      paidAtIso: "2026-12-28T04:15:00Z",
      totalReceivedPaise: 150000,
      creditUsedPaise: 0,
      creditAddedPaise: 0,
      advanceDiscountPaise: 0,
      allocations: [
        {
          chargeId: "dec",
          periodMonth: "2026-12",
          description: "Dec 2026 Monthly tuition",
          categoryLabel: "Monthly tuition",
          amountPaise: 150000,
        },
      ],
      splits: [
        { method: "UPI", amountPaise: 100000 },
        { method: "Cash", amountPaise: 50000 },
      ],
      collectedBy: "Neha Kapoor",
      status: "completed",
      idempotencyKey: "new",
      snapshot: {
        ...baseSnapshot,
        currentOutstandingAfterPaise: 0,
        futureChargesAfterPaise: 400000,
      },
    };

    const acct = deriveStudentAccount(
      "aarav",
      charges,
      [prevPay, newPay],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(acct.previousDuesPaise).toBe(0);
    expect(acct.currentFeesPaise).toBe(0);
    expect(acct.totalPayableNowPaise).toBe(0);
    expect(acct.futureChargesPaise).toBe(400000);
    expect(acct.creditBalancePaise).toBe(0);
    expect(acct.netLedgerBalancePaise).toBe(400000);

    const dash = computeFeeDashboardTotals(
      ["aarav"],
      charges,
      [prevPay, newPay],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(dash.totalOutstandingPaise).toBe(0); // Future excluded from currently due!
    expect(dash.upcomingChargesPaise).toBe(400000);

    const stmt = buildStudentStatement(
      "aarav",
      "2026-12-01",
      "2027-01-31",
      charges,
      [prevPay, newPay],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(stmt.rows.some((r) => r.ref === "RCP-2026-0028")).toBe(true);
    expect(stmt.currentPayableNowPaise).toBe(0);
    expect(stmt.upcomingChargesPaise).toBe(400000);
    expect(stmt.closingBalancePaise).toBe(400000);
  });

  it("blocks reversing a payment whose credit has already been consumed or refunded", () => {
    const pCredit: PaymentRecord = {
      id: "p-cr",
      receiptNo: "RCP-CR",
      studentId: "s1",
      paidOn: "2026-12-01",
      paidAtIso: "2026-12-01T05:00:00Z",
      totalReceivedPaise: 200000,
      creditUsedPaise: 0,
      creditAddedPaise: 100000,
      advanceDiscountPaise: 0,
      allocations: [],
      splits: [{ method: "UPI", amountPaise: 200000 }],
      collectedBy: "Neha",
      status: "completed",
      idempotencyKey: "k-cr",
      snapshot: baseSnapshot,
    };
    const pUseCredit: PaymentRecord = {
      ...pCredit,
      id: "p-use",
      receiptNo: "RCP-USE",
      totalReceivedPaise: 0,
      creditAddedPaise: 0,
      creditUsedPaise: 60000,
      idempotencyKey: "k-use",
    };
    const rRefund: RefundRecord = {
      id: "r1",
      refundNo: "RFD-1",
      studentId: "s1",
      refundedOn: "2026-12-10",
      amountPaise: 20000,
      method: "UPI",
      reason: "Partial refund",
      approvedBy: "Neha",
      createdAt: "2026-12-10T05:00:00Z",
    };

    const blocked = canReversePayment(
      pCredit,
      [pCredit, pUseCredit],
      [rRefund],
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain("₹800");

    // Once dependent credit-usage & refund are absent, reversal is allowed.
    expect(canReversePayment(pCredit, [pCredit], []).ok).toBe(true);
  });

  it("never double counts credit applications and tracks zero-value charges cleanly", () => {
    const charges: FeeCharge[] = [
      {
        id: "c-zero",
        studentId: "s1",
        categoryId: "registration",
        categoryLabel: "Registration",
        periodMonth: "2026-11",
        description: "Promotional ₹0 registration",
        dueDate: "2026-11-10",
        originalPaise: 0,
        discountPaise: 0,
        waiverPaise: 0,
      },
      {
        id: "c-dec",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-12",
        description: "Dec Tuition",
        dueDate: "2026-12-10",
        originalPaise: 100000,
        discountPaise: 0,
        waiverPaise: 0,
      },
    ];
    const p1: PaymentRecord = {
      id: "p1",
      receiptNo: "RCP-1",
      studentId: "s1",
      paidOn: "2026-11-20",
      paidAtIso: "2026-11-20T05:00:00Z",
      totalReceivedPaise: 100000,
      creditUsedPaise: 0,
      creditAddedPaise: 100000,
      advanceDiscountPaise: 0,
      allocations: [],
      splits: [{ method: "Cash", amountPaise: 100000 }],
      collectedBy: "Neha",
      status: "completed",
      idempotencyKey: "k1",
      snapshot: baseSnapshot,
    };
    const p2: PaymentRecord = {
      ...p1,
      id: "p2",
      receiptNo: "RCP-2",
      paidOn: "2026-12-05",
      paidAtIso: "2026-12-05T05:00:00Z",
      totalReceivedPaise: 0,
      creditAddedPaise: 0,
      creditUsedPaise: 100000,
      allocations: [
        {
          chargeId: "c-dec",
          periodMonth: "2026-12",
          description: "Dec Tuition",
          categoryLabel: "Tuition",
          amountPaise: 100000,
        },
      ],
      splits: [],
      idempotencyKey: "k2",
    };

    const acct = deriveStudentAccount(
      "s1",
      charges,
      [p1, p2],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(acct.charges[0].status).toBe("paid");
    expect(acct.charges[0].balancePaise).toBe(0);
    expect(acct.creditBalancePaise).toBe(0);
    expect(acct.totalPayableNowPaise).toBe(0);

    const stmt = buildStudentStatement(
      "s1",
      "2026-11-01",
      "2026-12-31",
      charges,
      [p1, p2],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(stmt.closingBalancePaise).toBe(0); // Only ₹1,00,000 fresh cash credited — never double counted!
  });

  it("uses largest-remainder rounding so payment method percentages always sum to 100%", () => {
    const pcts = computeRoundedPercentages([
      5800000, 3850000, 1700000, 350000, 0,
    ]);
    expect(pcts.reduce((s, x) => s + x, 0)).toBe(100);
    expect(computeRoundedPercentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(computeRoundedPercentages([0, 0, 0])).toEqual([0, 0, 0]);
  });

  it("sorts transactions newest-first and detects 10-minute duplicate warnings", () => {
    const older: PaymentRecord = {
      id: "p-old",
      receiptNo: "RCP-10",
      studentId: "s1",
      paidOn: "2026-12-28",
      paidAtIso: "2026-12-28T09:50:00Z",
      totalReceivedPaise: 150000,
      creditUsedPaise: 0,
      creditAddedPaise: 0,
      advanceDiscountPaise: 0,
      allocations: [],
      splits: [{ method: "Cash", amountPaise: 150000 }],
      collectedBy: "Neha",
      status: "completed",
      idempotencyKey: "k-old",
      snapshot: baseSnapshot,
    };
    const newer: PaymentRecord = {
      ...older,
      id: "p-new",
      receiptNo: "RCP-11",
      paidAtIso: "2026-12-28T09:56:00Z",
      idempotencyKey: "k-new",
    };

    expect(sortPaymentsNewestFirst([older, newer]).map((p) => p.id)).toEqual([
      "p-new",
      "p-old",
    ]);
    expect(
      findRecentDuplicatePayment(
        [older, newer],
        "s1",
        150000,
        "2026-12-28T10:00:00Z",
        10,
      )?.id,
    ).toBe("p-new");
    expect(
      findRecentDuplicatePayment(
        [older, newer],
        "s1",
        150000,
        "2026-12-28T10:15:00Z",
        10,
      ),
    ).toBeUndefined();
    expect(
      findRecentDuplicatePayment(
        [older, newer],
        "s1",
        200000,
        "2026-12-28T10:00:00Z",
        10,
      ),
    ).toBeUndefined();
  });

  it("redacts internal medical/hardship waiver notes on parent-facing statements and formats IST dates", () => {
    const charges: FeeCharge[] = [
      {
        id: "c-med",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-11",
        description: "Nov 2026 Tuition",
        dueDate: "2026-11-10",
        originalPaise: 300000,
        discountPaise: 0,
        waiverPaise: 300000,
        waiverNote: "Medical leave — sensitive injury detail",
      },
    ];
    const parentStmt = buildStudentStatement(
      "s1",
      "2026-11-01",
      "2026-11-30",
      charges,
      [],
      [],
      "2026-12-28",
      lateOff,
      { redactSensitiveNotes: true },
    );
    const wavRow = parentStmt.rows.find((r) => r.kind === "waiver");
    expect(wavRow?.label).toBe("Approved fee waiver (Nov 2026)");
    expect(wavRow?.label).not.toContain("injury");

    const staffStmt = buildStudentStatement(
      "s1",
      "2026-11-01",
      "2026-11-30",
      charges,
      [],
      [],
      "2026-12-28",
      lateOff,
      { redactSensitiveNotes: false },
    );
    expect(staffStmt.rows.find((r) => r.kind === "waiver")?.label).toContain(
      "sensitive injury detail",
    );
    expect(formatISTDate("2026-12-28")).toBe("28 Dec 2026");
  });

  it("keeps discounts overlapping waivers non-negative and reconciles dashboard totals", () => {
    const charges: FeeCharge[] = [
      {
        id: "c-ov",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-12",
        description: "Dec Tuition",
        dueDate: "2026-12-10",
        originalPaise: 100000,
        discountPaise: 60000,
        waiverPaise: 70000, // combined exceeds original!
      },
      {
        id: "c-curr",
        studentId: "s1",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-12",
        description: "Late-Dec Add-on",
        dueDate: "2026-12-30",
        originalPaise: 50000,
        discountPaise: 0,
        waiverPaise: 0,
      },
    ];
    const dash = computeFeeDashboardTotals(
      ["s1"],
      charges,
      [],
      [],
      "2026-12-28",
      lateOff,
    );
    expect(dash.accounts[0].charges[0].balancePaise).toBe(0);
    expect(dash.overdueAmountPaise).toBe(0);
    expect(dash.currentDueOnlyPaise).toBe(50000);
    expect(dash.totalOutstandingPaise).toBe(
      dash.overdueAmountPaise + dash.currentDueOnlyPaise,
    );
    expect(dash.combinedConcessionsPaise).toBe(
      dash.totalDiscountsPaise + dash.totalWaiversPaise,
    );
  });

  it("handles 24 months of historical charges and preserves immutable receipt snapshots", () => {
    const charges: FeeCharge[] = [];
    const payments: PaymentRecord[] = [];
    for (let i = 0; i < 24; i++) {
      const year = 2025 + Math.floor(i / 12);
      const month = (i % 12) + 1;
      const ym = `${year}-${String(month).padStart(2, "0")}`;
      const id = `chg-24-${ym}`;
      charges.push({
        id,
        studentId: "s-24",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: ym,
        description: `${ym} Monthly tuition`,
        dueDate: `${ym}-10`,
        originalPaise: 300000,
        discountPaise: 0,
        waiverPaise: 0,
      });
      // First 22 months fully paid; month 23 (Nov 2026) overdue; month 24 (Dec 2026) paid; Jan 2027 upcoming
      if (i < 22 || i === 23) {
        payments.push({
          id: `pay-24-${ym}`,
          receiptNo: `RCP-24-${String(i + 1).padStart(2, "0")}`,
          studentId: "s-24",
          paidOn: `${ym}-08`,
          paidAtIso: `${ym}-08T05:00:00Z`,
          totalReceivedPaise: 300000,
          creditUsedPaise: 0,
          creditAddedPaise: 0,
          advanceDiscountPaise: 0,
          allocations: [
            {
              chargeId: id,
              periodMonth: ym,
              description: `${ym} Monthly tuition`,
              categoryLabel: "Tuition",
              amountPaise: 300000,
            },
          ],
          splits: [{ method: "UPI", amountPaise: 300000 }],
          collectedBy: "Neha",
          status: "completed",
          idempotencyKey: `k-24-${i}`,
          snapshot: {
            ...baseSnapshot,
            originalChargesPaise: 300000,
            netPayableBeforePaise: 300000,
          },
        });
      }
    }
    charges.push({
      id: "chg-24-2027-01",
      studentId: "s-24",
      categoryId: "tuition",
      categoryLabel: "Tuition",
      periodMonth: "2027-01",
      description: "2027-01 Monthly tuition",
      dueDate: "2027-01-10",
      originalPaise: 350000, // Revised future fee
      discountPaise: 0,
      waiverPaise: 0,
      isFuture: true,
    });

    const acct = deriveStudentAccount(
      "s-24",
      charges,
      payments,
      [],
      "2026-12-28",
      lateOff,
    );
    expect(acct.charges.filter((c) => c.balancePaise === 0)).toHaveLength(23);
    expect(
      acct.charges.filter((c) => !c.isFuture && c.balancePaise > 0),
    ).toHaveLength(1);
    expect(acct.previousDuesPaise).toBe(300000);
    expect(acct.futureChargesPaise).toBe(350000);
    // Historical snapshot remains completely immutable despite future fee revision!
    expect(payments[0].snapshot.originalChargesPaise).toBe(300000);

    const stmt = buildStudentStatement(
      "s-24",
      "2025-01-01",
      "2027-01-31",
      charges,
      payments,
      [],
      "2026-12-28",
      lateOff,
    );
    expect(stmt.rows.length).toBeGreaterThan(45); // Multi-page volume
    expect(stmt.closingBalancePaise).toBe(650000); // ₹3,000 overdue + ₹3,500 upcoming
    expect(stmt.currentPayableNowPaise).toBe(300000);
    expect(stmt.upcomingChargesPaise).toBe(350000);
  });

  it("reconciles full lifecycle: collection, cancellation, replacement, refund, and credit", () => {
    const chg: FeeCharge[] = [
      {
        id: "c-life",
        studentId: "s-life",
        categoryId: "tuition",
        categoryLabel: "Tuition",
        periodMonth: "2026-12",
        description: "Dec 2026 Tuition",
        dueDate: "2026-12-10",
        originalPaise: 200000,
        discountPaise: 0,
        waiverPaise: 0,
      },
    ];
    const cancelled: PaymentRecord = {
      id: "p-bad",
      receiptNo: "RCP-L1",
      studentId: "s-life",
      paidOn: "2026-12-05",
      paidAtIso: "2026-12-05T05:00:00Z",
      totalReceivedPaise: 200000,
      creditUsedPaise: 0,
      creditAddedPaise: 0,
      advanceDiscountPaise: 0,
      allocations: [
        {
          chargeId: "c-life",
          periodMonth: "2026-12",
          description: "Dec 2026 Tuition",
          categoryLabel: "Tuition",
          amountPaise: 200000,
        },
      ],
      splits: [{ method: "Cash", amountPaise: 200000 }],
      collectedBy: "Accountant",
      status: "cancelled",
      idempotencyKey: "kl1",
      replacedByPaymentId: "p-good",
      reversalReason: "Entered wrong mode",
      reversedAt: "2026-12-06T05:00:00Z",
      snapshot: baseSnapshot,
    };
    const replacement: PaymentRecord = {
      ...cancelled,
      id: "p-good",
      receiptNo: "RCP-L2",
      paidOn: "2026-12-06",
      paidAtIso: "2026-12-06T06:00:00Z",
      totalReceivedPaise: 250000,
      creditAddedPaise: 50000,
      splits: [{ method: "UPI", amountPaise: 250000 }],
      status: "completed",
      replacesPaymentId: "p-bad",
      replacedByPaymentId: undefined,
      reversalReason: undefined,
      reversedAt: undefined,
      idempotencyKey: "kl2",
    };
    const refund: RefundRecord = {
      id: "rf-life",
      refundNo: "RFD-L1",
      studentId: "s-life",
      refundedOn: "2026-12-08",
      amountPaise: 20000,
      method: "UPI",
      reason: "Partial excess refund",
      approvedBy: "Neha",
      createdAt: "2026-12-08T05:00:00Z",
    };

    const acct = deriveStudentAccount(
      "s-life",
      chg,
      [cancelled, replacement],
      [refund],
      "2026-12-28",
      lateOff,
    );
    expect(acct.totalPayableNowPaise).toBe(0);
    expect(acct.creditBalancePaise).toBe(30000); // ₹500 excess - ₹200 refund = ₹300 credit
    expect(acct.netLedgerBalancePaise).toBe(-30000);

    const stmt = buildStudentStatement(
      "s-life",
      "2026-12-01",
      "2026-12-31",
      chg,
      [cancelled, replacement],
      [refund],
      "2026-12-28",
      lateOff,
    );
    expect(stmt.closingBalancePaise).toBe(-30000);
    expect(stmt.creditBalancePaise).toBe(30000);
  });
});

describe("review to ledger reconciliation", () => {
  const today = "2026-12-28";
  const line = (month: string): FeeCharge => ({
    id: month,
    studentId: "s",
    categoryId: "tuition",
    categoryLabel: "Tuition",
    description: "Tuition " + month,
    periodMonth: month,
    dueDate: month + "-10",
    originalPaise: 100000,
    discountPaise: 0,
    waiverPaise: 0,
  });
  const future = ["2027-01", "2027-02", "2027-03"].map(line);
  const terms = {
    cycle: "calendar_month",
    firstMonthMode: "full",
    freeLastNDays: 0,
    advanceDiscountBps: 500,
    advanceDiscountMinMonths: 3,
  } as const;
  const receipt: PaymentRecord = {
    id: "p",
    studentId: "s",
    receiptNo: "R",
    paidOn: today,
    paidAtIso: today + "T08:00:00Z",
    totalReceivedPaise: 0,
    creditAddedPaise: 0,
    creditUsedPaise: 0,
    advanceDiscountPaise: 0,
    allocations: [],
    splits: [],
    collectedBy: "Admin",
    status: "completed",
    idempotencyKey: "k",
    snapshot: baseSnapshot,
  };
  const account = (
    lines: FeeCharge[],
    payments: PaymentRecord[] = [],
    policy = lateOff,
  ) => deriveStudentAccount("s", lines, payments, [], today, policy);
  function collect(
    before: ReturnType<typeof account>,
    cash: number,
    credit = false,
  ) {
    const splits: PaymentRecord["splits"] = cash
      ? [{ method: "Cash", amountPaise: cash }]
      : [];
    const draft = allocatePaymentOldestFirst(
      before.charges,
      cash + (credit ? before.creditBalancePaise : 0),
      true,
    );
    const result = prepareCollection(
      before,
      { ...draft, auto: true, splits, applyCredit: credit },
      terms,
    );
    if (!result.ok) throw Error(result.error);
    expect(
      result.allocations.reduce((n, a) => n + a.amountPaise, 0) +
        result.creditAddedPaise,
    ).toBe(cash + result.creditUsedPaise);
    return { ...receipt, ...result, splits, totalReceivedPaise: cash };
  }
  it.each([285000, 300000, 314000])(
    "settles three advance months, accounts for excess and reverses exactly (%i paise)",
    (cash) => {
      const p = collect(account(future), cash);
      expect(p.advanceDiscountPaise).toBe(15000);
      const after = account(future, [p]);
      expect(after.futureChargesPaise).toBe(0);
      expect(after.creditBalancePaise).toBe(cash - 285000);
      expect(after.charges.map((c) => c.paidPaise + c.discountPaise)).toEqual([
        100000, 100000, 100000,
      ]);
      const statement = buildStudentStatement(
        "s",
        today,
        "2027-03-31",
        future,
        [p],
        [],
        today,
        lateOff,
      );
      expect(statement.closingBalancePaise).toBe(after.netLedgerBalancePaise);
      const reversed = account(future, [{ ...p, status: "cancelled" }]);
      expect(reversed.futureChargesPaise).toBe(300000);
      expect(reversed.totalDiscountsPaise).toBe(0);
    },
  );
  it("does not grant the third month discount for a token allocation", () => {
    expect(collect(account(future), 200001).advanceDiscountPaise).toBe(0);
  });
  it("moves a future charge into dues at month rollover", () => {
    const jan = deriveStudentAccount(
      "s",
      [{ ...future[0], isFuture: true }],
      [],
      [],
      "2027-01-01",
      lateOff,
    );
    expect(jan.currentFeesPaise).toBe(100000);
    expect(jan.futureChargesPaise).toBe(0);
  });
  it("retains the ₹100 late debit and ₹1,000 receipt when an admin waives the remaining ₹100", () => {
    const charge = line("2026-11");
    const policy = { ...lateOff, enabled: true };
    const payment = collect(account([charge], [], policy), 100000);
    const original = structuredClone(payment);
    const paid = account([charge], [payment], policy);
    expect(paid.totalPayableNowPaise).toBe(10000);
    const event = {
      id: "w1",
      chargeId: charge.id,
      assessedLatePaise: 10000,
      amountPaise: 10000,
      reason: "Private hardship",
      waivedBy: "Admin",
      createdAt: "2026-12-28T19:00:00Z",
    };
    const apply = (changes: Partial<typeof event>) =>
      recordLateFeeWaiver(paid.charges[0], "admin", { ...event, ...changes });
    expect(
      recordLateFeeWaiver(paid.charges[0], "accountant", event),
    ).toBeNull();
    expect(apply({ reason: " " })).toBeNull();
    expect(apply({ amountPaise: 10001 })).toBeNull();
    const partial = {
      ...charge,
      lateFeeWaivers: apply({ amountPaise: 4000 })!,
    };
    const next = collect(account([partial], [payment], policy), 2000);
    expect(next.allocations[0].assessedLatePaise).toBe(10000);
    const remaining = account(
      [partial],
      [payment, { ...next, id: "p2" }],
      policy,
    ).charges[0];
    expect(remaining.balancePaise).toBe(4000);
    expect(
      recordLateFeeWaiver(remaining, "admin", {
        ...event,
        id: "w2",
        amountPaise: 4001,
      }),
    ).toBeNull();
    const updated = { ...charge, lateFeeWaivers: apply({})! };
    const after = account([updated], [payment], policy);
    expect(after.totalPayableNowPaise).toBe(0);
    expect(after.totalWaiversPaise).toBe(10000);
    expect(after.charges[0].lateFeeGrossPaise).toBe(10000);
    const statement = (end: string, redact = false) =>
      buildStudentStatement(
        "s",
        "2026-11-01",
        end,
        [updated],
        [payment],
        [],
        "2026-12-29",
        policy,
        { redactSensitiveNotes: redact },
      );
    expect(statement(today).closingBalancePaise).toBe(10000);
    const final = statement("2026-12-29");
    expect(final.rows.map((r) => [r.kind, r.runningBalancePaise])).toEqual([
      ["opening", 0],
      ["charge", 100000],
      ["late_fee", 110000],
      ["payment", 10000],
      ["waiver", 0],
      ["closing", 0],
    ]);
    expect(final.rows[4].label).toContain("Private hardship");
    expect(JSON.stringify(statement("2026-12-29", true))).not.toContain(
      "Private hardship",
    );
    expect(payment).toEqual(original);
  });
  it("preserves assessed late fees after principal is paid, including full settlement", () => {
    const lines = [line("2026-11")];
    const enabled = { ...lateOff, enabled: true };
    for (const amount of [100000, 105000, 110000]) {
      const p = collect(account(lines, [], enabled), amount);
      const after = account(lines, [p], enabled);
      expect(after.totalLateFeesPaise).toBe(10000);
      expect(
        computeFeeDashboardTotals(["s"], lines, [p], [], today, enabled)
          .overdueLateFeesPaise,
      ).toBe(110000 - amount);
      expect(after.previousDuesPaise).toBe(110000 - amount);
      expect(waivablePrincipal(after.charges[0])).toBe(0);
      expect(
        buildStudentStatement(
          "s",
          "2026-11-01",
          today,
          lines,
          [p],
          [],
          today,
          enabled,
        ).closingBalancePaise,
      ).toBe(after.netLedgerBalancePaise);
    }
  });
  it("only consumes the credit actually allocated", () => {
    const before = account(
      [line("2026-11")],
      [{ ...receipt, creditAddedPaise: 150000 }],
    );
    const p = collect(before, 0, true);
    expect([p.creditUsedPaise, p.creditAddedPaise]).toEqual([100000, 0]);
  });
  it("does not use later deposits to justify reversing spent credit", () => {
    const original = { ...receipt, creditAddedPaise: 50000 };
    const spent = {
      ...receipt,
      id: "spent",
      paidAtIso: today + "T09:00:00Z",
      creditUsedPaise: 50000,
    };
    const later = { ...original, id: "later", paidAtIso: today + "T10:00:00Z" };
    expect(canReversePayment(original, [later, spent, original], []).ok).toBe(
      false,
    );
  });
  it("rejects malformed, stale and repeated allocations and overflowing split totals", () => {
    const before = account(future);
    const [a] = allocatePaymentOldestFirst(
      before.charges,
      100000,
      true,
    ).allocations;
    for (const allocations of [
      [a, a],
      [{ ...a, chargeId: "foreign" }],
      ...[NaN, -1, 1.5, 100001].map((amountPaise) => [{ ...a, amountPaise }]),
    ]) {
      expect(
        prepareCollection(
          before,
          {
            allocations,
            applyCredit: false,
            splits: [{ method: "Cash", amountPaise: 300000 }],
          },
          terms,
        ).ok,
      ).toBe(false);
    }
    expect(
      validateSplitPayment([
        { method: "Cash", amountPaise: Number.MAX_SAFE_INTEGER },
        { method: "UPI", amountPaise: 1 },
      ]).ok,
    ).toBe(false);
    for (const v of ["1 2", "1,2", "4₹2"])
      expect(parseMoneyRupees(v).ok).toBe(false);
  });
  it("uses IST for cancelled receipts and removes private notes from parent statements", () => {
    const p = {
      ...receipt,
      status: "cancelled" as const,
      totalReceivedPaise: 50000,
      reversalReason: "private",
      reversedAt: today + "T20:30:00Z",
    };
    const stmt = buildStudentStatement(
      "s",
      today,
      "2026-12-29",
      [
        {
          ...line("2026-12"),
          dueDate: today,
          discountNote: "private",
          discountPaise: 1000,
        },
      ],
      [p],
      [],
      today,
      lateOff,
      { redactSensitiveNotes: true },
    );
    expect(stmt.rows.find((r) => r.kind === "reversal")?.date).toBe(
      "2026-12-29",
    );
    expect(JSON.stringify(stmt)).not.toContain("private");
  });
  it("applies concessions to eligible untouched lines only and caps waivers at the unpaid amount", () => {
    const c = line("2026-12");
    const p = collect(account([c]), 60000);
    const rule: ConcessionRecord = {
      id: "discount",
      studentId: "s",
      categoryId: "all",
      kind: "full_scholarship",
      value: 0,
      label: "Aid",
      reason: "private",
      effectiveFrom: "2026-12-01",
      expiresOn: today,
      status: "active",
      source: "manual",
      createdAt: today,
    };
    expect(applyConcession(c, rule, "2026-12", [p])).toEqual(c);
    expect(applyConcession(future[0], rule, "2026-12", [])).toEqual(future[0]);
    expect(applyConcession(c, rule, "2026-12", []).discountPaise).toBe(100000);
    expect(waivablePrincipal(account([c], [p]).charges[0])).toBe(40000);
  });
  it("uses the latest effective student, batch or class rule, including zero", () => {
    const rule = {
      categoryId: "tuition",
      status: "active",
      createdAt: today,
      createdBy: "Admin",
      effectiveFrom: "2026-01-01",
    } as const;
    const rules = [
      { ...rule, scope: "class", id: "1", targetId: "c", amountPaise: 1500 },
      { ...rule, scope: "batch", id: "2", targetId: "b", amountPaise: 1000 },
      {
        ...rule,
        scope: "student",
        id: "3",
        targetId: "s",
        amountPaise: 0,
        effectiveFrom: "2027-03-01",
      },
    ] as const;
    const targets = { student: "s", batch: "b", class: "c" };
    expect(tuitionForDate([...rules], targets, today, {})).toBe(1000);
    expect(tuitionForDate([...rules], targets, "2027-03-01", {})).toBe(0);
    expect(
      tuitionForDate(
        [rules[0], { ...rules[1], status: "retired" }],
        targets,
        today,
        {},
      ),
    ).toBe(1500);
  });

  it("separates gross receipts, credit, refunds and net cash for a month", () => {
    const paid = {
      ...receipt,
      creditAddedPaise: 100000,
      totalReceivedPaise: 100000,
      splits: [{ method: "Cash" as const, amountPaise: 100000 }],
    };
    const refunded: RefundRecord = {
      id: "r",
      refundNo: "R1",
      studentId: "s",
      refundedOn: today,
      amountPaise: 50000,
      method: "Cash",
      reason: "private reason",
      approvedBy: "Admin",
      createdAt: today + "T10:00:00Z",
    };
    const dash = computeFeeDashboardTotals(
      ["s", "s"],
      [],
      [paid, { ...paid, status: "cancelled", id: "void" }],
      [refunded],
      today,
      lateOff,
    );
    expect(dash.monthCollectionPaise).toBe(100000);
    expect(dash.monthRefundPaise).toBe(50000);
    expect(dash.monthNetPaise).toBe(50000);
    expect(dash.totalCreditsPaise).toBe(50000);
    const stmt = buildStudentStatement(
      "s",
      today,
      today,
      [],
      [paid],
      [refunded],
      today,
      lateOff,
      { redactSensitiveNotes: true },
    );
    expect(JSON.stringify(stmt)).not.toContain("private reason");
    expect(stmt.closingBalancePaise).toBe(-50000);
  });
});
