"use client";
import { prepareCollection } from "@/lib/fee-collection";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Plus,
  Printer,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import {
  addMonthsToYM,
  allocatePaymentOldestFirst,
  deriveStudentAccount,
  findRecentDuplicatePayment,
  formatISTDate,
  formatISTDateTime,
  formatMoneyINR,
  formatMonthLabel,
  parseMoneyRupees,
  validateManualAllocations,
  waivableLateFee,
} from "@/lib/fee-math";
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type PaymentRecord,
  type PaymentSplit,
} from "@/lib/fee-types";
import { PROTOTYPE_INSTITUTE } from "@/lib/student-prototype";
import { formatIndianMobile, todayInKolkata } from "@/lib/student-types";
import { usePrototypeStore } from "@/components/prototype/prototype-store";
import { StudentShell } from "@/components/students/student-shell";
import { ReceiptPrintPreview } from "./receipt-print";
import "@/components/students/students.css";
import "./fees.css";

type SplitDraft = { method: PaymentMethod; amount: string; reference: string };

export function CollectFeeWorkspace() {
  const params = useSearchParams();
  const store = usePrototypeStore();
  const today = todayInKolkata();
  const currentYM = today.slice(0, 7);
  const replacesParam = params.get("replaces") || undefined;

  const activeStudents = useMemo(
    () => store.students.filter((s) => s.active),
    [store.students],
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(
    () => params.get("student") || "proto-stu-0001",
  );
  const [mobileStep, setMobileStep] = useState<"list" | "form">(() =>
    params.get("student") ? "form" : "list",
  );
  const pickerScrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTop = useRef(0);

  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [showCleared, setShowCleared] = useState(false);
  const [applyCredit, setApplyCredit] = useState(false);
  const [splits, setSplits] = useState<SplitDraft[]>([
    { method: "UPI", amount: "", reference: "" },
  ]);
  const [manualAmounts, setManualAmounts] = useState<Record<string, string>>(
    {},
  );
  const [note, setNote] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<PaymentRecord | null>(null);
  const [printTarget, setPrintTarget] = useState<PaymentRecord | null>(null);
  const [dupWarning, setDupWarning] = useState<PaymentRecord | null>(null);

  const [idemKey, setIdemKey] = useState(() => "pay-" + crypto.randomUUID());
  const submitLock = useRef(false);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return activeStudents.filter((s) => {
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.student_id.toLowerCase().includes(q) ||
        s.guardian_name.toLowerCase().includes(q) ||
        (digits.length >= 2 && s.mobile.includes(digits))
      );
    });
  }, [activeStudents, query]);

  const selectedStudent = useMemo(
    () => store.students.find((s) => s.id === selectedId) ?? activeStudents[0],
    [store.students, selectedId, activeStudents],
  );

  const account = useMemo(
    () =>
      selectedStudent
        ? deriveStudentAccount(
            selectedStudent.id,
            store.charges,
            store.payments,
            store.refunds,
            today,
            store.lateFeePolicy,
          )
        : null,
    [
      selectedStudent,
      store.charges,
      store.payments,
      store.refunds,
      today,
      store.lateFeePolicy,
    ],
  );

  const parsedSplits: PaymentSplit[] = useMemo(() => {
    return splits
      .map((s) => {
        const p = parseMoneyRupees(s.amount);
        return {
          method: s.method,
          amountPaise: p.ok ? p.value : 0,
          reference: s.reference.trim() || undefined,
        };
      })
      .filter((s) => s.amountPaise > 0);
  }, [splits]);

  const totalFreshPaise = parsedSplits.reduce((s, x) => s + x.amountPaise, 0);
  const offeredCredit = applyCredit && account ? account.creditBalancePaise : 0;
  const totalAvailablePaise = totalFreshPaise + offeredCredit;

  const requested = useMemo(() => {
    if (!account)
      return { ok: true as const, allocations: [], creditAddedPaise: 0 };
    if (mode === "auto") {
      return {
        ok: true as const,
        ...allocatePaymentOldestFirst(
          account.charges,
          totalAvailablePaise,
          true,
        ),
      };
    }
    const map: Record<string, number> = {};
    for (const [k, v] of Object.entries(manualAmounts)) {
      const p = parseMoneyRupees(v);
      if (!p.ok) return p;
      if (p.value > 0) map[k] = p.value;
    }
    return validateManualAllocations(account.charges, map, totalAvailablePaise);
  }, [account, mode, totalAvailablePaise, manualAmounts]);

  const allocationPreview = useMemo(() => {
    if (!account) return { ok: false as const, error: "Select a student." };
    if (!requested.ok) return requested;
    return prepareCollection(
      account,
      {
        splits: parsedSplits,
        allocations: requested.allocations,
        auto: mode === "auto",
        applyCredit,
      },
      store.features.advanceDiscounts ? store.billingSettings : null,
    );
  }, [
    account,
    requested,
    mode,
    parsedSplits,
    applyCredit,
    store.features.advanceDiscounts,
    store.billingSettings,
  ]);
  const creditUsedPaise = allocationPreview.ok
    ? allocationPreview.creditUsedPaise
    : 0;
  const advanceDiscountPaise = allocationPreview.ok
    ? allocationPreview.advanceDiscountPaise
    : 0;

  function selectStudent(id: string) {
    if (pickerScrollRef.current) {
      savedScrollTop.current = pickerScrollRef.current.scrollTop;
    }
    setNote("");
    setMode("auto");
    setReviewOpen(false);
    setSelectedId(id);
    setMobileStep("form");
    setReceipt(null);
    setError("");
    setDupWarning(null);

    setShowCleared(false);
    setManualAmounts({});
    setApplyCredit(false);
    setSplits([{ method: "UPI", amount: "", reference: "" }]);
    setIdemKey("pay-" + crypto.randomUUID());
  }

  function backToStudentList() {
    setMobileStep("list");
    setReceipt(null);
    requestAnimationFrame(() => {
      if (pickerScrollRef.current) {
        pickerScrollRef.current.scrollTop = savedScrollTop.current;
      }
    });
  }

  function fillQuickAmount(paise: number, methodOverride?: PaymentMethod) {
    const rupees = formatMoneyINR(paise).replace(/[₹,]/g, "");
    setSplits((prev) => [
      {
        method: methodOverride ?? prev[0].method,
        amount: rupees,
        reference: "",
      },
    ]);

    setError("");
  }

  function setPrimaryMethod(method: PaymentMethod) {
    setSplits((prev) => {
      const next = [...prev];
      next[0] = {
        ...next[0],
        method,
        reference: next[0].method === method ? next[0].reference : "",
      };
      return next;
    });
  }

  function addFutureMonth() {
    if (!account || !selectedStudent) return;
    const maxYM = account.charges.reduce(
      (max, c) => (c.periodMonth > max ? c.periodMonth : max),
      currentYM,
    );
    const nextYM = addMonthsToYM(maxYM, 1);
    if (!store.ensureFutureMonthCharge(selectedStudent.id, nextYM))
      return store.showToast("Set a tuition fee for this month first.");
    store.showToast(`Added ${formatMonthLabel(nextYM)} advance tuition line.`);
  }

  function openReview() {
    setError("");
    if (!selectedStudent) return;
    if (!allocationPreview.ok) {
      setError(allocationPreview.error);
      return;
    }
    const invalidSplit = splits.find((s) => {
      if (!s.amount.trim()) return splits.length > 1 || !!s.reference.trim();
      const p = parseMoneyRupees(s.amount);
      return (
        !p.ok ||
        (p.value <= 0 &&
          !(splits.length === 1 && applyCredit && !s.reference.trim()))
      );
    });
    if (invalidSplit) {
      setError(`Enter a valid positive amount for ${invalidSplit.method}.`);
      return;
    }
    if (totalFreshPaise === 0 && creditUsedPaise === 0) {
      setError("Enter a payment amount or allocate credit to a fee.");
      return;
    }
    // Check 10-minute duplicate-amount warning (separate from idempotency protection!)
    if (totalFreshPaise > 0) {
      const recent = findRecentDuplicatePayment(
        store.payments,
        selectedStudent.id,
        totalFreshPaise,
        new Date().toISOString(),
        10,
      );
      if (recent) {
        setDupWarning(recent);
        return;
      }
    }
    setReviewOpen(true);
  }

  function confirmPayment() {
    if (
      !requested.ok ||
      submitLock.current ||
      !selectedStudent ||
      !allocationPreview.ok
    )
      return;
    submitLock.current = true;
    try {
      const res = store.collectPayment({
        studentId: selectedStudent.id,
        splits: parsedSplits,
        allocations: requested.allocations,
        auto: mode === "auto",
        applyCredit,
        note,
        idempotencyKey: idemKey,
        replacesPaymentId: replacesReceipt ? replacesParam : undefined,
      });
      if (!res.ok) {
        setError(res.error);
        setReviewOpen(false);
        return;
      }
      setReceipt(res.payment);
      setReviewOpen(false);
      setDupWarning(null);

      setSplits([{ method: "UPI", amount: "", reference: "" }]);
      setManualAmounts({});
      setApplyCredit(false);
      setNote("");
      setIdemKey("pay-" + crypto.randomUUID());
    } finally {
      submitLock.current = false;
    }
  }

  const batchLabel = selectedStudent
    ? (store.batchMap.get(selectedStudent.batch_id)?.label ?? "—")
    : "—";
  const payableNowTotal = account
    ? account.previousDuesPaise + account.currentFeesPaise
    : 0;
  const quickCurrent = Math.max(0, payableNowTotal - offeredCredit);
  const quickAll = Math.max(
    0,
    (account?.totalOutstandingPaise ?? 0) - offeredCredit,
  );
  const actionableCharges = useMemo(
    () =>
      account
        ? account.charges.filter((c) => !c.isFuture && c.balancePaise > 0)
        : [],
    [account],
  );
  const upcomingChargesList = useMemo(
    () =>
      account
        ? account.charges.filter((c) => c.isFuture && c.balancePaise > 0)
        : [],
    [account],
  );
  const clearedChargesList = useMemo(
    () => (account ? account.charges.filter((c) => c.balancePaise === 0) : []),
    [account],
  );
  const replacesReceipt = replacesParam
    ? store.payments.find(
        (p) =>
          p.id === replacesParam &&
          p.studentId === selectedId &&
          p.status === "cancelled" &&
          !p.replacedByPaymentId &&
          store.role === "admin",
      )?.receiptNo
    : undefined;

  return (
    <StudentShell
      activeSection="collect"
      institute={PROTOTYPE_INSTITUTE}
      role={store.role}
      onRoleChange={store.setRole}
    >
      <div className="fm-page-pad">
        <div className="sm-page-head">
          <div className="sm-page-title-block">
            <h1>Collect Fees</h1>
            <p className="fm-subtitle">
              Fast payment collection with separated payable now, upcoming fees,
              partial allocations and split modes.
            </p>
          </div>
          {replacesReceipt && (
            <span
              className="fm-pill fm-pill--info"
              style={{ padding: "5px 10px" }}
            >
              Replacement for {replacesReceipt}
            </span>
          )}
        </div>

        <div
          className={`fm-collect-grid ${mobileStep === "form" ? "is-mobile-form" : "is-mobile-list"}`}
        >
          {/* Student Picker */}
          <section
            className="panel fm-card fm-picker-panel"
            aria-label="Student picker"
          >
            <div className="sm-search-box">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search students for collection"
                placeholder="Name, ID or mobile"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="fm-student-picker" ref={pickerScrollRef}>
              {matches.map((s) => {
                const a = deriveStudentAccount(
                  s.id,
                  store.charges,
                  store.payments,
                  store.refunds,
                  today,
                  store.lateFeePolicy,
                );
                const dueNow = a.previousDuesPaise + a.currentFeesPaise;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`fm-picker-item ${s.id === selectedStudent?.id ? "is-selected" : ""}`}
                    onClick={() => selectStudent(s.id)}
                  >
                    <span className="fm-picker-text">
                      <strong>{s.name}</strong>
                      <small>
                        {s.student_id} · {store.batchMap.get(s.batch_id)?.label}
                      </small>
                    </span>
                    <span style={{ textAlign: "right", flexShrink: 0 }}>
                      <span
                        className={`fm-picker-due ${dueNow > 0 ? "is-due" : "is-ok"}`}
                        style={{ display: "block" }}
                      >
                        {dueNow > 0 ? formatMoneyINR(dueNow) : "Clear"}
                      </span>
                      {a.futureChargesPaise > 0 && (
                        <small
                          style={{
                            fontSize: "10px",
                            color: "#64748b",
                            display: "block",
                          }}
                        >
                          +{formatMoneyINR(a.futureChargesPaise)} upcoming
                        </small>
                      )}
                    </span>
                  </button>
                );
              })}
              {!matches.length && (
                <p
                  className="fm-card-sub"
                  style={{ padding: "12px 4px", textAlign: "center" }}
                >
                  No students match “{query}”.
                </p>
              )}
            </div>
          </section>

          {/* Main collection pane */}
          <div className="fm-collect-form-pane">
            {mobileStep === "form" && (
              <button
                type="button"
                className="sm-btn sm-btn--secondary sm-btn--sm fm-mobile-back"
                onClick={backToStudentList}
              >
                <ArrowLeft size={15} /> Change student
              </button>
            )}

            {receipt ? (
              <section className="panel fm-success-card">
                <span className="fm-success-icon">
                  <CheckCircle2 size={32} />
                </span>
                <h2>Payment recorded — {receipt.receiptNo}</h2>
                <p className="fm-subtitle">
                  Received{" "}
                  <strong>{formatMoneyINR(receipt.totalReceivedPaise)}</strong>{" "}
                  from <strong>{receipt.snapshot.studentName}</strong> (
                  {receipt.snapshot.studentCode}).
                </p>

                <div
                  className="fm-summary-strip"
                  style={{ width: "100%", maxWidth: "560px" }}
                >
                  <div className="fm-mini-stat">
                    <small>Current outstanding</small>
                    <strong
                      style={{
                        color:
                          receipt.snapshot.currentOutstandingAfterPaise > 0
                            ? "#b91c1c"
                            : "#047857",
                      }}
                    >
                      {receipt.snapshot.currentOutstandingAfterPaise > 0
                        ? formatMoneyINR(
                            receipt.snapshot.currentOutstandingAfterPaise,
                          )
                        : "₹0 (Clear)"}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Upcoming charges</small>
                    <strong>
                      {formatMoneyINR(receipt.snapshot.futureChargesAfterPaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Available credit</small>
                    <strong
                      style={{
                        color:
                          receipt.snapshot.creditBalanceAfterPaise > 0
                            ? "#047857"
                            : undefined,
                      }}
                    >
                      {formatMoneyINR(receipt.snapshot.creditBalanceAfterPaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Net ledger balance</small>
                    <strong>
                      {formatMoneyINR(receipt.snapshot.balanceAfterPaise)}
                    </strong>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    flexWrap: "wrap",
                    justifyContent: "center",
                  }}
                >
                  <button
                    type="button"
                    className="sm-btn sm-btn--primary"
                    onClick={() => setPrintTarget(receipt)}
                  >
                    <Printer size={16} /> View / Print receipt
                  </button>
                  <Link
                    href={`/prototype/receipts/?statement=${encodeURIComponent(receipt.studentId)}`}
                    className="sm-btn sm-btn--secondary"
                  >
                    View statement
                  </Link>
                  <button
                    type="button"
                    className="sm-btn sm-btn--secondary"
                    onClick={() => {
                      setReceipt(null);
                      setMobileStep("list");
                    }}
                  >
                    Collect another payment
                  </button>
                </div>
              </section>
            ) : selectedStudent && account ? (
              <section className="panel fm-card">
                <div className="fm-card-head">
                  <div style={{ minWidth: 0 }}>
                    <h2 className="fm-wrap-anywhere">{selectedStudent.name}</h2>
                    <p className="fm-card-sub">
                      {selectedStudent.student_id} · Guardian:{" "}
                      {selectedStudent.guardian_name} (+91{" "}
                      {formatIndianMobile(selectedStudent.mobile)}) ·{" "}
                      {batchLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="sm-btn sm-btn--secondary sm-btn--sm"
                    onClick={addFutureMonth}
                  >
                    <Plus size={14} /> Add advance month
                  </button>
                </div>

                <div className="fm-summary-strip">
                  <div className="fm-mini-stat">
                    <small>Previous overdue</small>
                    <strong
                      style={{
                        color:
                          account.previousDuesPaise > 0 ? "#b91c1c" : undefined,
                      }}
                    >
                      {formatMoneyINR(account.previousDuesPaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Current due</small>
                    <strong>{formatMoneyINR(account.currentFeesPaise)}</strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Upcoming (not due)</small>
                    <strong>
                      {formatMoneyINR(account.futureChargesPaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Available credit</small>
                    <strong
                      style={{
                        color:
                          account.creditBalancePaise > 0
                            ? "#047857"
                            : undefined,
                      }}
                    >
                      {formatMoneyINR(account.creditBalancePaise)}
                    </strong>
                  </div>
                </div>

                {/* Fee lines & allocation mode */}
                <div className="fm-card-head" style={{ marginTop: "8px" }}>
                  <h3>Month-wise charges</h3>
                  <div
                    className="sm-pill-tabs"
                    role="tablist"
                    aria-label="Allocation mode"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === "auto"}
                      onClick={() => setMode("auto")}
                    >
                      Oldest dues first
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === "manual"}
                      onClick={() => setMode("manual")}
                    >
                      Manual allocation
                    </button>
                  </div>
                </div>

                <div className="fm-charge-list">
                  {/* Actionable outstanding charges first */}
                  {actionableCharges.length > 0 ? (
                    <>
                      <div className="fm-charge-group-label">
                        Due now ({actionableCharges.length})
                      </div>
                      {actionableCharges.map((c) => {
                        const previewAlloc = allocationPreview.ok
                          ? (allocationPreview.allocations.find(
                              (a) => a.chargeId === c.id,
                            )?.amountPaise ?? 0)
                          : 0;
                        return (
                          <div
                            key={c.id}
                            className={`fm-charge-row ${c.isOverdue ? "is-overdue" : ""}`}
                          >
                            <div>
                              <strong>{c.description}</strong>
                              <div className="fm-charge-meta">
                                <span
                                  className={`fm-pill ${c.isOverdue ? "fm-pill--danger" : "fm-pill--warn"}`}
                                >
                                  {c.isOverdue ? "overdue" : c.status}
                                </span>
                                <span>Due {formatISTDate(c.dueDate)}</span>
                                <span>
                                  Orig {formatMoneyINR(c.originalPaise)}
                                </span>
                                {c.discountPaise > 0 && (
                                  <span>
                                    Disc −{formatMoneyINR(c.discountPaise)}
                                  </span>
                                )}
                                {c.waiverPaise > 0 && (
                                  <span>
                                    Waived −{formatMoneyINR(c.waiverPaise)}
                                  </span>
                                )}
                                {c.lateFeeNetPaise > 0 && (
                                  <span>
                                    Late +{formatMoneyINR(c.lateFeeNetPaise)}
                                  </span>
                                )}
                                {c.paidPaise > 0 && (
                                  <span>
                                    Paid {formatMoneyINR(c.paidPaise)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <strong
                                style={{ display: "block", fontSize: "13.5px" }}
                              >
                                {formatMoneyINR(c.balancePaise)}
                              </strong>
                              {mode === "manual" ? (
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  className="fm-alloc-input"
                                  aria-label={`Allocate amount for ${c.description}`}
                                  placeholder="0"
                                  value={manualAmounts[c.id] ?? ""}
                                  onChange={(e) =>
                                    setManualAmounts((prev) => ({
                                      ...prev,
                                      [c.id]: e.target.value,
                                    }))
                                  }
                                />
                              ) : previewAlloc > 0 ? (
                                <span
                                  style={{
                                    fontSize: "11.5px",
                                    color: "#1d4ed8",
                                    fontWeight: 600,
                                  }}
                                >
                                  Alloc {formatMoneyINR(previewAlloc)}
                                </span>
                              ) : null}
                            </div>
                            {store.role === "admin" &&
                              waivableLateFee(c) > 0 && (
                                <details className="fm-late-waiver">
                                  <summary>
                                    Waive {formatMoneyINR(waivableLateFee(c))}{" "}
                                    late fee
                                  </summary>
                                  <form
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const reason = String(
                                        new FormData(e.currentTarget).get(
                                          "reason",
                                        ) ?? "",
                                      );
                                      if (
                                        !store.waiveLateFee(
                                          c.id,
                                          waivableLateFee(c),
                                          reason,
                                        )
                                      )
                                        store.showToast(
                                          "Enter a reason and check the remaining late fee.",
                                        );
                                    }}
                                  >
                                    <label className="sm-field">
                                      Waiver reason (staff only)
                                      <input
                                        name="reason"
                                        required
                                        maxLength={200}
                                        pattern=".*\S.*"
                                      />
                                    </label>
                                    <button
                                      type="submit"
                                      className="sm-btn sm-btn--secondary"
                                    >
                                      Confirm waiver
                                    </button>
                                  </form>
                                </details>
                              )}
                          </div>
                        );
                      })}
                    </>
                  ) : (
                    <div className="fm-cleared-empty">
                      <CheckCircle2 size={16} />
                      <span>All current dues are cleared.</span>
                    </div>
                  )}

                  {/* Upcoming / future charges clearly separated */}
                  {upcomingChargesList.length > 0 && (
                    <>
                      <div className="fm-charge-group-label is-upcoming">
                        Upcoming charges — not yet due (
                        {upcomingChargesList.length})
                      </div>
                      {upcomingChargesList.map((c) => {
                        const previewAlloc = allocationPreview.ok
                          ? (allocationPreview.allocations.find(
                              (a) => a.chargeId === c.id,
                            )?.amountPaise ?? 0)
                          : 0;
                        return (
                          <div key={c.id} className="fm-charge-row is-upcoming">
                            <div>
                              <strong>{c.description}</strong>
                              <div className="fm-charge-meta">
                                <span className="fm-pill fm-pill--info">
                                  upcoming
                                </span>
                                <span>Due {formatISTDate(c.dueDate)}</span>
                                <span>
                                  Orig {formatMoneyINR(c.originalPaise)}
                                </span>
                                {c.discountPaise > 0 && (
                                  <span>
                                    Disc −{formatMoneyINR(c.discountPaise)}
                                  </span>
                                )}
                                {c.paidPaise > 0 && (
                                  <span>
                                    Advance paid {formatMoneyINR(c.paidPaise)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <strong
                                style={{ display: "block", fontSize: "13.5px" }}
                              >
                                {formatMoneyINR(c.balancePaise)}
                              </strong>
                              {mode === "manual" ? (
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  className="fm-alloc-input"
                                  aria-label={`Allocate amount for ${c.description}`}
                                  placeholder="0"
                                  value={manualAmounts[c.id] ?? ""}
                                  onChange={(e) =>
                                    setManualAmounts((prev) => ({
                                      ...prev,
                                      [c.id]: e.target.value,
                                    }))
                                  }
                                />
                              ) : previewAlloc > 0 ? (
                                <span
                                  style={{
                                    fontSize: "11.5px",
                                    color: "#1d4ed8",
                                    fontWeight: 600,
                                  }}
                                >
                                  Alloc {formatMoneyINR(previewAlloc)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </>
                  )}

                  {/* Cleared historical charges collapsed by default */}
                  {clearedChargesList.length > 0 && (
                    <div className="fm-cleared-section">
                      <button
                        type="button"
                        className="fm-cleared-toggle"
                        aria-expanded={showCleared}
                        onClick={() => setShowCleared((v) => !v)}
                      >
                        {showCleared
                          ? `Hide cleared history (${clearedChargesList.length})`
                          : `Show cleared history (${clearedChargesList.length})`}
                      </button>
                      {showCleared && (
                        <div
                          className="fm-charge-list"
                          style={{ marginTop: "6px" }}
                        >
                          {clearedChargesList.map((c) => (
                            <div key={c.id} className="fm-charge-row is-paid">
                              <div>
                                <strong>{c.description}</strong>
                                <div className="fm-charge-meta">
                                  <span className="fm-pill fm-pill--ok">
                                    {c.status}
                                  </span>
                                  <span>Due {formatISTDate(c.dueDate)}</span>
                                  <span>
                                    Orig {formatMoneyINR(c.originalPaise)}
                                  </span>
                                  {c.discountPaise > 0 && (
                                    <span>
                                      Disc −{formatMoneyINR(c.discountPaise)}
                                    </span>
                                  )}
                                  {c.waiverPaise > 0 && (
                                    <span>
                                      Waived −{formatMoneyINR(c.waiverPaise)}
                                    </span>
                                  )}
                                  {c.paidPaise > 0 && (
                                    <span>
                                      Paid {formatMoneyINR(c.paidPaise)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <strong
                                style={{ fontSize: "13px", color: "#047857" }}
                              >
                                Cleared
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Payment input & quick mode controls */}
                <div
                  style={{ marginTop: "14px", display: "grid", gap: "10px" }}
                >
                  <div className="fm-quick-methods">
                    <span
                      style={{
                        fontSize: "12px",
                        fontWeight: 600,
                        color: "#475569",
                      }}
                    >
                      Quick mode:
                    </span>
                    <button
                      type="button"
                      className={`fm-quick-mode-btn ${splits[0]?.method === "Cash" ? "is-active" : ""}`}
                      onClick={() => setPrimaryMethod("Cash")}
                    >
                      Cash
                    </button>
                    <button
                      type="button"
                      className={`fm-quick-mode-btn ${splits[0]?.method === "UPI" ? "is-active" : ""}`}
                      onClick={() => setPrimaryMethod("UPI")}
                    >
                      UPI
                    </button>
                    {payableNowTotal > 0 && (
                      <button
                        type="button"
                        className="sm-btn sm-btn--secondary sm-btn--sm"
                        onClick={() => fillQuickAmount(quickCurrent)}
                      >
                        Payable now ({formatMoneyINR(quickCurrent)})
                      </button>
                    )}
                    {account.totalOutstandingPaise > payableNowTotal && (
                      <button
                        type="button"
                        className="sm-btn sm-btn--secondary sm-btn--sm"
                        onClick={() => fillQuickAmount(quickAll)}
                      >
                        Incl. upcoming ({formatMoneyINR(quickAll)})
                      </button>
                    )}
                  </div>

                  {account.creditBalancePaise > 0 && (
                    <label className="sm-confirm-check sm-inline-check">
                      <input
                        type="checkbox"
                        checked={applyCredit}
                        onChange={(e) => setApplyCredit(e.target.checked)}
                      />
                      <span>
                        Apply available student credit (
                        {formatMoneyINR(account.creditBalancePaise)})
                      </span>
                    </label>
                  )}

                  {splits.map((sp, i) => (
                    <div key={i} className="fm-split-row">
                      <select
                        aria-label={`Payment method ${i + 1}`}
                        value={sp.method}
                        onChange={(e) =>
                          setSplits((prev) =>
                            prev.map((row, idx) =>
                              idx === i
                                ? {
                                    ...row,
                                    method: e.target.value as PaymentMethod,
                                    reference: "",
                                  }
                                : row,
                            ),
                          )
                        }
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Amount ${i + 1}`}
                        placeholder="Amount (₹)"
                        value={sp.amount}
                        onChange={(e) => {
                          setSplits((prev) =>
                            prev.map((row, idx) =>
                              idx === i
                                ? { ...row, amount: e.target.value }
                                : row,
                            ),
                          );
                        }}
                      />
                      {sp.method !== "Cash" && (
                        <input
                          type="text"
                          className="fm-split-ref"
                          aria-label={`Reference ${i + 1}`}
                          placeholder="Ref / UTR (optional)"
                          value={sp.reference}
                          onChange={(e) =>
                            setSplits((prev) =>
                              prev.map((row, idx) =>
                                idx === i
                                  ? { ...row, reference: e.target.value }
                                  : row,
                              ),
                            )
                          }
                        />
                      )}
                      {splits.length > 1 && (
                        <button
                          type="button"
                          className="sm-icon-btn"
                          aria-label="Remove split"
                          onClick={() =>
                            setSplits((prev) =>
                              prev.filter((_, idx) => idx !== i),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  ))}

                  {store.features.splitPayments && splits.length < 3 && (
                    <button
                      type="button"
                      className="sm-text-btn"
                      style={{ justifySelf: "start" }}
                      onClick={() =>
                        setSplits((prev) => [
                          ...prev,
                          { method: "Cash", amount: "", reference: "" },
                        ])
                      }
                    >
                      + Split payment method
                    </button>
                  )}

                  <input
                    type="text"
                    aria-label="Payment note"
                    placeholder="Note (optional)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />

                  <div className="fm-calc-box">
                    <div className="fm-calc-row">
                      <span>Fresh payment received</span>
                      <strong>{formatMoneyINR(totalFreshPaise)}</strong>
                    </div>
                    {creditUsedPaise > 0 && (
                      <div className="fm-calc-row">
                        <span>Credit applied</span>
                        <strong>{formatMoneyINR(creditUsedPaise)}</strong>
                      </div>
                    )}
                    {advanceDiscountPaise > 0 && (
                      <div className="fm-calc-row">
                        <span>
                          Advance payment discount (
                          {allocationPreview.ok && allocationPreview.months}{" "}
                          future months)
                        </span>
                        <strong>−{formatMoneyINR(advanceDiscountPaise)}</strong>
                      </div>
                    )}
                    {allocationPreview.ok &&
                      allocationPreview.creditAddedPaise > 0 && (
                        <div className="fm-calc-row">
                          <span>Excess added to unallocated credit</span>
                          <strong>
                            {formatMoneyINR(allocationPreview.creditAddedPaise)}
                          </strong>
                        </div>
                      )}
                    <div className="fm-calc-row is-total">
                      <span>Total allocated + credit</span>
                      <span>
                        {formatMoneyINR(totalFreshPaise + creditUsedPaise)}
                      </span>
                    </div>
                  </div>

                  {error && (
                    <div className="sm-banner sm-banner--danger" role="alert">
                      <AlertTriangle size={17} />
                      <p>{error}</p>
                    </div>
                  )}

                  <div className="fm-sticky-review">
                    <div style={{ fontSize: "12px", color: "#475569" }}>
                      <div>
                        Payable now:{" "}
                        <strong>{formatMoneyINR(payableNowTotal)}</strong>
                      </div>
                      {account.futureChargesPaise > 0 && (
                        <div>
                          Upcoming: {formatMoneyINR(account.futureChargesPaise)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="sm-btn sm-btn--primary"
                      onClick={openReview}
                    >
                      <Wallet size={16} /> Review{" "}
                      {totalFreshPaise > 0
                        ? formatMoneyINR(totalFreshPaise)
                        : "payment"}
                    </button>
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        </div>

        {/* 10-minute duplicate payment warning modal (separate from idempotency key) */}
        {dupWarning && (
          <div className="sm-overlay sm-overlay--center" role="presentation">
            <div
              className="sm-confirm-card"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="dup-pay-title"
            >
              <h3 id="dup-pay-title">Possible duplicate payment</h3>
              <div className="fm-dup-alert">
                <AlertTriangle
                  size={17}
                  style={{ flexShrink: 0, marginTop: "2px" }}
                />
                <span>
                  A matching payment of{" "}
                  <strong>
                    {formatMoneyINR(dupWarning.totalReceivedPaise)}
                  </strong>{" "}
                  was recorded for{" "}
                  <strong>{dupWarning.snapshot.studentName}</strong> within the
                  last 10 minutes.
                </span>
              </div>
              <p
                style={{
                  fontSize: "13px",
                  color: "#334155",
                  margin: "8px 0 0",
                }}
              >
                Receipt <strong>{dupWarning.receiptNo}</strong> ·{" "}
                {dupWarning.splits.map((s) => s.method).join(" + ")} ·{" "}
                {formatISTDateTime(dupWarning.paidAtIso)}
              </p>
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => setDupWarning(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => {
                    setDupWarning(null);
                    setReviewOpen(true);
                  }}
                >
                  Continue anyway
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn--primary"
                  onClick={() => setPrintTarget(dupWarning)}
                >
                  <Printer size={15} /> View existing receipt
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Review & confirm modal */}
        {reviewOpen && selectedStudent && allocationPreview.ok && account && (
          <div className="sm-overlay sm-overlay--center" role="presentation">
            <div
              className="sm-confirm-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rev-pay-title"
            >
              <h3 id="rev-pay-title">Confirm fee collection</h3>
              <p>
                <strong>{selectedStudent.name}</strong> (
                {selectedStudent.student_id}) · Fresh payment:{" "}
                <strong>{formatMoneyINR(totalFreshPaise)}</strong>
                {creditUsedPaise > 0
                  ? ` + Credit: ${formatMoneyINR(creditUsedPaise)}`
                  : ""}
              </p>
              <div className="fm-confirm-breakdown">
                <div className="fm-confirm-heading">
                  Payment method breakdown
                </div>
                {parsedSplits.map((sp, i) => (
                  <div key={i} className="fm-calc-row">
                    <span>
                      {sp.method}
                      {sp.reference ? ` (Ref: ${sp.reference})` : ""}
                    </span>
                    <strong>{formatMoneyINR(sp.amountPaise)}</strong>
                  </div>
                ))}
                {creditUsedPaise > 0 && (
                  <div className="fm-calc-row">
                    <span>Existing credit applied</span>
                    <strong>{formatMoneyINR(creditUsedPaise)}</strong>
                  </div>
                )}
                <div className="fm-calc-row is-total">
                  <span>Total fresh received</span>
                  <span>{formatMoneyINR(totalFreshPaise)}</span>
                </div>
              </div>

              <div className="fm-confirm-breakdown">
                <div className="fm-confirm-heading">Allocation</div>
                {advanceDiscountPaise > 0 && (
                  <div className="fm-calc-row">
                    <span>Advance discount</span>
                    <strong>−{formatMoneyINR(advanceDiscountPaise)}</strong>
                  </div>
                )}
                {allocationPreview.allocations.map((a) => (
                  <div key={a.chargeId} className="fm-calc-row">
                    <span>
                      {a.description}
                      {a.isFuture ? " (Upcoming)" : ""}
                    </span>
                    <strong>{formatMoneyINR(a.amountPaise)}</strong>
                  </div>
                ))}
                {allocationPreview.creditAddedPaise > 0 && (
                  <div className="fm-calc-row">
                    <span>Added to unallocated credit</span>
                    <strong style={{ color: "#047857" }}>
                      {formatMoneyINR(allocationPreview.creditAddedPaise)}
                    </strong>
                  </div>
                )}
              </div>

              <div className="fm-calc-box" style={{ marginBottom: "10px" }}>
                <div className="fm-calc-row">
                  <span>Current outstanding after payment</span>
                  <strong>
                    {formatMoneyINR(
                      Math.max(
                        0,
                        payableNowTotal -
                          allocationPreview.allocations
                            .filter((a) => !a.isFuture)
                            .reduce((s, a) => s + a.amountPaise, 0),
                      ),
                    )}
                  </strong>
                </div>
                <div className="fm-calc-row">
                  <span>Upcoming charges (not yet due)</span>
                  <strong>
                    {formatMoneyINR(
                      Math.max(
                        0,
                        account.futureChargesPaise -
                          allocationPreview.allocations
                            .filter((a) => a.isFuture)
                            .reduce((s, a) => s + a.amountPaise, 0) -
                          advanceDiscountPaise,
                      ),
                    )}
                  </strong>
                </div>
                {allocationPreview.creditAddedPaise > 0 ||
                creditUsedPaise > 0 ? (
                  <div className="fm-calc-row">
                    <span>Credit balance after payment</span>
                    <strong style={{ color: "#047857" }}>
                      {formatMoneyINR(
                        Math.max(
                          0,
                          account.creditBalancePaise -
                            creditUsedPaise +
                            allocationPreview.creditAddedPaise,
                        ),
                      )}
                    </strong>
                  </div>
                ) : null}
              </div>
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => setReviewOpen(false)}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn--primary"
                  onClick={confirmPayment}
                >
                  Confirm &amp; issue receipt
                </button>
              </div>
            </div>
          </div>
        )}

        {printTarget && (
          <ReceiptPrintPreview
            payment={printTarget}
            features={store.features}
            replacementReceiptNo={
              printTarget.replacedByPaymentId
                ? store.payments.find(
                    (x) => x.id === printTarget.replacedByPaymentId,
                  )?.receiptNo
                : undefined
            }
            onClose={() => setPrintTarget(null)}
          />
        )}

        {store.toast && (
          <div className="sm-toast" role="status" aria-live="polite">
            <CheckCircle2 size={17} />
            <span>{store.toast}</span>
          </div>
        )}
      </div>
    </StudentShell>
  );
}
