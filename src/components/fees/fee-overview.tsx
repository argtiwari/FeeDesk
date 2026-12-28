"use client";
import { waivablePrincipal } from "@/lib/fee-collection";
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Archive,
  Calculator,
  CheckCircle2,
  Pencil,
  Percent,
  Plus,
  Printer,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import {
  calculateFirstMonthCharge,
  computeFeeDashboardTotals,
  formatISTDate,
  formatISTDateTime,
  formatMoneyINR,
  formatMonthLabel,
  parseMoneyRupees,
  parsePercentToBps,
  sortPaymentsNewestFirst,
} from "@/lib/fee-math";
import {
  PAYMENT_METHODS,
  WAIVER_REASON_LABELS,
  type ConcessionKind,
  type FeeCategory,
  type FeeRuleScope,
  type PaymentRecord,
  type WaiverReasonCode,
} from "@/lib/fee-types";
import type { FeatureKey } from "@/lib/feature-config";
import { PROTOTYPE_INSTITUTE } from "@/lib/student-prototype";
import { isValidCalendarDate, todayInKolkata } from "@/lib/student-types";
import { usePrototypeStore } from "@/components/prototype/prototype-store";
import { StudentShell } from "@/components/students/student-shell";
import { ReceiptPrintPreview } from "./receipt-print";
import "@/components/students/students.css";
import "./fees.css";

type FeeTab = "overview" | "structures" | "concessions" | "late" | "features";

const FEATURE_LABELS: { key: FeatureKey; label: string; note: string }[] = [
  {
    key: "customReceiptBranding",
    label: "Custom receipt branding",
    note: "Show institute logo on printed receipts",
  },
  {
    key: "a5Receipt",
    label: "A5 half-page receipt",
    note: "Enable compact A5 receipt layout",
  },
  {
    key: "thermalReceipt80mm",
    label: "80mm thermal receipt",
    note: "Enable thermal POS printer format",
  },
  {
    key: "studentFeeStatement",
    label: "Student fee statement",
    note: "Enable printable date-range ledger",
  },
  {
    key: "splitPayments",
    label: "Split payments",
    note: "Accept Cash + UPI in one receipt",
  },
  {
    key: "advanceDiscounts",
    label: "Advance payment discounts",
    note: "Preview multi-month advance concession",
  },
  {
    key: "waivers",
    label: "Month waivers",
    note: "Allow approved selected-month waivers",
  },
  {
    key: "lateFees",
    label: "Late fee engine",
    note: "Allow configuring optional late fees",
  },
  {
    key: "correctionRequests",
    label: "Correction requests",
    note: "Accountant request → Admin reversal",
  },
  {
    key: "whatsappReminderPreview",
    label: "WhatsApp reminder preview",
    note: "Manual click-to-chat sharing only",
  },
  {
    key: "effectiveDatedRevisions",
    label: "Effective-dated fee revisions",
    note: "Schedule future fee revisions",
  },
];

export function FeeOverviewWorkspace() {
  const store = usePrototypeStore();
  const canAdmin = store.role === "admin";
  const today = todayInKolkata();
  const [tab, setTab] = useState<FeeTab>("overview");
  const [devModeEnabled] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("dev") === "1",
  );
  const [showDevTools, setShowDevTools] = useState(false);
  const [printPayment, setPrintPayment] = useState<PaymentRecord | null>(null);

  // Fee Structure form state
  const [catName, setCatName] = useState("");
  const [catFreq, setCatFreq] =
    useState<FeeCategory["frequency"]>("occasional");
  const [ruleScope, setRuleScope] = useState<FeeRuleScope>("class");
  const [ruleTarget, setRuleTarget] = useState("cls-senior");
  const [ruleCat, setRuleCat] = useState("tuition");
  const [ruleAmt, setRuleAmt] = useState("");
  const [ruleDate, setRuleDate] = useState("2027-01-01");
  const [ruleNote, setRuleNote] = useState("");
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editRuleAmt, setEditRuleAmt] = useState("");
  const [editRuleDate, setEditRuleDate] = useState("");
  const [editRuleNote, setEditRuleNote] = useState("");

  // First-month preview calculator state (defaults to prompt's ₹300 + ₹500 on 27 Dec!)
  const [calcJoinDate, setCalcJoinDate] = useState("2026-12-27");
  const [calcMonthly, setCalcMonthly] = useState("300");
  const [calcReg, setCalcReg] = useState("500");

  // Concession / waiver forms
  const [conStudent, setConStudent] = useState("proto-stu-0003");
  const [conCat, setConCat] = useState("tuition");
  const [conKind, setConKind] = useState<ConcessionKind>("fixed");
  const [conValue, setConValue] = useState("500");
  const [conLabel, setConLabel] = useState("");
  const [conReason, setConReason] = useState("");
  const [conFrom, setConFrom] = useState("2027-01-01");
  const [conExpires, setConExpires] = useState("");
  const [conErr, setConErr] = useState("");

  const [wavStudent, setWavStudent] = useState("proto-stu-0003");
  const [wavChargeId, setWavChargeId] = useState("");
  const [wavKind, setWavKind] = useState<"full" | "partial">("full");
  const [wavAmt, setWavAmt] = useState("");
  const [wavCode, setWavCode] = useState<WaiverReasonCode>("medical_leave");
  const [wavNote, setWavNote] = useState("");
  const [wavErr, setWavErr] = useState("");

  const activeStudents = useMemo(
    () => store.students.filter((s) => s.active),
    [store.students],
  );
  const totals = useMemo(
    () =>
      computeFeeDashboardTotals(
        activeStudents.map((s) => s.id),
        store.charges,
        store.payments,
        store.refunds,
        today,
        store.lateFeePolicy,
      ),
    [
      activeStudents,
      store.charges,
      store.payments,
      store.refunds,
      today,
      store.lateFeePolicy,
    ],
  );

  const recentPayments = useMemo(
    () => sortPaymentsNewestFirst(store.payments).slice(0, 8),
    [store.payments],
  );

  const calcMonthlyParsed = parseMoneyRupees(calcMonthly);
  const calcRegParsed = parseMoneyRupees(calcReg);
  const joinPreview =
    isValidCalendarDate(calcJoinDate) &&
    calcMonthlyParsed.ok &&
    calcRegParsed.ok &&
    Number.isSafeInteger(calcMonthlyParsed.value + calcRegParsed.value)
      ? calculateFirstMonthCharge(
          calcJoinDate,
          calcMonthlyParsed.value,
          calcRegParsed.value,
          store.billingSettings,
        )
      : null;

  const wavCharges =
    totals.accounts
      .find((a) => a.studentId === wavStudent)
      ?.charges.filter((c) => waivablePrincipal(c) > 0) ?? [];

  const targetOptions = useMemo(() => {
    if (ruleScope === "class") {
      return store.classes
        .filter((c) => c.status === "active")
        .map((c) => ({ id: c.id, label: c.name }));
    }
    if (ruleScope === "batch") {
      return store.batches
        .filter((b) => b.status === "active")
        .map((b) => ({
          id: b.id,
          label: store.batchMap.get(b.id)?.label ?? b.name,
        }));
    }
    return activeStudents.map((s) => ({
      id: s.id,
      label: `${s.name} (${s.student_id})`,
    }));
  }, [ruleScope, store.classes, store.batches, store.batchMap, activeStudents]);

  function handleSaveRule() {
    const parsed = parseMoneyRupees(ruleAmt);
    if (!parsed.ok || !ruleAmt.trim() || !isValidCalendarDate(ruleDate))
      return store.showToast("Enter a valid fee and effective date.");
    if (
      store.saveFeeRule({
        categoryId: ruleCat,
        scope: ruleScope,
        targetId: ruleTarget,
        amountPaise: parsed.value,
        effectiveFrom: ruleDate,
        note: ruleNote.trim() || undefined,
      })
    ) {
      setRuleAmt("");
      setRuleNote("");
    }
  }

  function handleAddConcession() {
    setConErr("");
    let val = 0;
    if (conKind === "fixed") {
      const p = parseMoneyRupees(conValue);
      if (!p.ok || p.value <= 0) {
        setConErr("Enter a positive fixed discount amount.");
        return;
      }
      val = p.value;
    } else if (conKind === "percent") {
      const p = parsePercentToBps(conValue);
      if (!p.ok || p.value <= 0) {
        setConErr("Enter a valid percentage between 0.01 and 100.");
        return;
      }
      val = p.value;
    }
    const label =
      conLabel.trim() ||
      (conKind === "full_scholarship"
        ? "Full scholarship (100%)"
        : conKind === "fixed"
          ? `Discount ${formatMoneyINR(val)}`
          : `Discount ${conValue}%`);
    const res = store.saveConcession({
      studentId: conStudent,
      categoryId: conCat,
      kind: conKind,
      value: val,
      label,
      reason: conReason,
      effectiveFrom: conFrom,
      expiresOn: conExpires || undefined,
      source: "manual",
    });
    if (!res.ok) setConErr(res.error);
    else {
      setConLabel("");
      setConReason("");
    }
  }

  function handleApplyWaiver() {
    setWavErr("");
    const targetId = wavChargeId || wavCharges[0]?.id || "";
    if (!targetId) {
      setWavErr("Select a fee line to waive.");
      return;
    }
    let paise = 0;
    if (wavKind === "partial") {
      const p = parseMoneyRupees(wavAmt);
      if (!p.ok || p.value <= 0) {
        setWavErr("Enter a valid partial waiver amount.");
        return;
      }
      paise = p.value;
    }
    const res = store.applyMonthWaiver({
      chargeId: targetId,
      kind: wavKind,
      amountPaise: paise,
      reasonCode: wavCode,
      reasonNote: wavNote,
    });
    if (!res.ok) setWavErr(res.error);
    else {
      setWavAmt("");
      setWavNote("");
    }
  }

  const pendingCorrCount = store.correctionRequests.filter(
    (r) => r.status === "pending",
  ).length;

  return (
    <StudentShell
      activeSection="dashboard"
      institute={PROTOTYPE_INSTITUTE}
      role={store.role}
      onRoleChange={store.setRole}
    >
      <div className="fm-page-pad">
        <div className="sm-page-head">
          <div className="sm-page-title-block">
            <h1>Fees &amp; Dashboard</h1>
            <p className="fm-subtitle">
              Live collection totals, fee structures, discounts, waivers and
              configurable billing rules. Fictional in-memory prototype.
            </p>
          </div>
          <div className="sm-head-actions">
            <Link href="/prototype/collect/" className="sm-btn sm-btn--primary">
              <Wallet size={17} /> Collect fee
            </Link>
          </div>
        </div>

        {!canAdmin && (
          <div className="sm-role-banner" role="status">
            <ShieldCheck size={16} />
            <span>
              <strong>Accountant view:</strong> You can view totals, collect
              fees, print receipts and submit correction requests. Fee
              structures, discounts, waivers and late fees require Institute
              Admin.
            </span>
          </div>
        )}

        {/* KPI strip — unified single calculation */}
        <div className="fm-kpi-grid">
          <div className="panel fm-kpi fm-kpi--ok">
            <small>Today’s gross collection</small>
            <strong>{formatMoneyINR(totals.todayCollectionPaise)}</strong>
            <span>{formatISTDate(today)}</span>
          </div>
          <div className="panel fm-kpi fm-kpi--info">
            <small>Monthly gross collection</small>
            <strong>{formatMoneyINR(totals.monthCollectionPaise)}</strong>
            <span>
              {formatMonthLabel(today.slice(0, 7))} · Refunds{" "}
              {formatMoneyINR(totals.monthRefundPaise)}
            </span>
          </div>
          <div className="panel fm-kpi fm-kpi--warn">
            <small>Total outstanding</small>
            <strong>{formatMoneyINR(totals.totalOutstandingPaise)}</strong>
            <span>
              Current {formatMoneyINR(totals.currentDueOnlyPaise)} · Overdue{" "}
              {formatMoneyINR(totals.overdueAmountPaise)}
            </span>
          </div>
          <div className="panel fm-kpi fm-kpi--danger">
            <small>Overdue</small>
            <strong>{formatMoneyINR(totals.overdueAmountPaise)}</strong>
            <span>
              {store.lateFeePolicy.enabled || totals.overdueLateFeesPaise > 0
                ? `Incl. ${formatMoneyINR(totals.overdueLateFeesPaise)} late fees`
                : `Late fees OFF · ${totals.pendingStudentCount} due`}
            </span>
          </div>
          <div className="panel fm-kpi">
            <small>Upcoming / Credit</small>
            <strong>{formatMoneyINR(totals.upcomingChargesPaise)}</strong>
            <span>Credit held: {formatMoneyINR(totals.totalCreditsPaise)}</span>
          </div>
          <div className="panel fm-kpi">
            <small>Combined concessions</small>
            <strong>{formatMoneyINR(totals.combinedConcessionsPaise)}</strong>
            <span>
              Disc {formatMoneyINR(totals.totalDiscountsPaise)} · Waiv{" "}
              {formatMoneyINR(totals.totalWaiversPaise)}
            </span>
          </div>
        </div>

        {/* Navigation tabs */}
        <div className="panel fm-tabs-bar">
          <div
            className="fm-tabs-scroll"
            role="tablist"
            aria-label="Fee management sections"
          >
            {(
              [
                ["overview", "Overview"],
                ["structures", "Fee Structures"],
                ["concessions", "Discounts & Waivers"],
                ["late", "Late Fees"],
                ...(showDevTools
                  ? ([["features", "Feature Flags (Dev)"]] as const)
                  : []),
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className="fm-tab-btn"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            {pendingCorrCount > 0 && (
              <Link
                href="/prototype/receipts/"
                className="fm-pill fm-pill--warn"
              >
                {pendingCorrCount} correction request
                {pendingCorrCount === 1 ? "" : "s"}
              </Link>
            )}
            {devModeEnabled && (
              <button
                type="button"
                className="sm-text-btn"
                style={{ fontSize: "11.5px", color: "#64748b" }}
                onClick={() => {
                  setShowDevTools((v) => {
                    const next = !v;
                    if (next) setTab("features");
                    else if (tab === "features") setTab("overview");
                    return next;
                  });
                }}
              >
                <Settings2 size={13} />{" "}
                {showDevTools ? "Hide dev flags" : "Dev flags"}
              </button>
            )}
          </div>
        </div>

        {tab === "overview" && (
          <div className="fm-grid-2">
            <section className="panel fm-card">
              <div className="fm-card-head">
                <div>
                  <h2>Recent transactions</h2>
                  <p className="fm-card-sub">
                    Includes cancelled receipts for complete audit history.
                  </p>
                </div>
                <Link href="/prototype/receipts/" className="sm-text-btn">
                  All receipts &amp; statements →
                </Link>
              </div>
              <div className="fm-table-wrap">
                <table className="fm-table">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Student</th>
                      <th>Mode</th>
                      <th>Status</th>
                      <th className="is-num">Amount</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {recentPayments.map((p) => (
                      <tr
                        key={p.id}
                        style={
                          p.status === "cancelled"
                            ? { opacity: 0.72 }
                            : undefined
                        }
                      >
                        <td>
                          <strong>{p.receiptNo}</strong>
                          <div
                            style={{
                              fontSize: "11px",
                              color: "#64748b",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {formatISTDateTime(p.paidAtIso)}
                          </div>
                        </td>
                        <td>
                          {p.snapshot.studentName}
                          <div style={{ fontSize: "11px", color: "#64748b" }}>
                            {p.snapshot.batchName}
                          </div>
                        </td>
                        <td>{p.splits.map((s) => s.method).join(" + ")}</td>
                        <td>
                          <span
                            className={`fm-pill ${p.status === "completed" ? "fm-pill--ok" : "fm-pill--danger"}`}
                          >
                            {p.status === "completed"
                              ? "Completed"
                              : "Cancelled"}
                          </span>
                        </td>
                        <td className="is-num">
                          <strong
                            style={
                              p.status === "cancelled"
                                ? {
                                    textDecoration: "line-through",
                                    color: "#64748b",
                                  }
                                : undefined
                            }
                          >
                            {formatMoneyINR(p.totalReceivedPaise)}
                          </strong>
                        </td>
                        <td className="is-num">
                          <button
                            type="button"
                            className="sm-btn sm-btn--secondary sm-btn--sm"
                            onClick={() => setPrintPayment(p)}
                          >
                            <Printer size={13} /> Receipt
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="sm-field-stack">
              <section className="panel fm-card">
                <div className="fm-card-head">
                  <div>
                    <h2>Payment method breakdown</h2>
                    <p className="fm-card-sub">
                      {formatMonthLabel(today.slice(0, 7))} completed receipts
                    </p>
                  </div>
                </div>
                <div className="fm-breakdown">
                  {PAYMENT_METHODS.map((m) => {
                    const amt = totals.byMethod[m] ?? 0;
                    const pct = totals.methodPercentages[m] ?? 0;
                    return (
                      <div key={m} className="fm-break-row">
                        <div className="fm-break-top">
                          <span>{m}</span>
                          <strong>
                            {formatMoneyINR(amt)}{" "}
                            <span style={{ color: "#64748b", fontWeight: 500 }}>
                              ({pct}%)
                            </span>
                          </strong>
                        </div>
                        <div className="fm-bar">
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="panel fm-card">
                <div className="fm-card-head">
                  <h3>Quick actions</h3>
                </div>
                <div style={{ display: "grid", gap: "8px" }}>
                  <Link
                    href="/prototype/collect/"
                    className="sm-btn sm-btn--primary"
                  >
                    <Wallet size={16} /> Fast fee collection
                  </Link>
                  <Link
                    href="/prototype/pending/"
                    className="sm-btn sm-btn--secondary"
                  >
                    Pending fees &amp; WhatsApp reminders
                  </Link>
                  <Link
                    href="/prototype/receipts/"
                    className="sm-btn sm-btn--secondary"
                  >
                    Receipts, reversals &amp; statements
                  </Link>
                </div>
              </section>
            </div>
          </div>
        )}

        {tab === "structures" && (
          <div className="sm-field-stack">
            <section className="panel fm-card">
              <div className="fm-card-head">
                <div>
                  <h2>Effective-dated fee rules</h2>
                  <p className="fm-card-sub">
                    Priority: Individual student agreement → Batch override →
                    Class default. Editing or retiring never alters historical
                    charges.
                  </p>
                </div>
              </div>
              <div className="fm-table-wrap">
                <table className="fm-table">
                  <thead>
                    <tr>
                      <th>Scope</th>
                      <th>Target</th>
                      <th>Category</th>
                      <th>Effective</th>
                      <th className="is-num">Amount</th>
                      {canAdmin && <th className="is-num">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {store.feeRules.map((r) => {
                      const targetName =
                        r.scope === "class"
                          ? (store.classMap.get(r.targetId)?.name ?? r.targetId)
                          : r.scope === "batch"
                            ? (store.batchMap.get(r.targetId)?.label ??
                              r.targetId)
                            : (store.students.find((s) => s.id === r.targetId)
                                ?.name ?? r.targetId);
                      const catLabel =
                        store.feeCategories.find((c) => c.id === r.categoryId)
                          ?.name ?? r.categoryId;
                      const isEditing = editingRuleId === r.id;
                      return (
                        <tr
                          key={r.id}
                          style={
                            r.status === "retired"
                              ? { opacity: 0.62 }
                              : undefined
                          }
                        >
                          <td>
                            <span
                              className={`fm-pill ${
                                r.status === "retired"
                                  ? "fm-pill--muted"
                                  : r.scope === "student"
                                    ? "fm-pill--info"
                                    : r.scope === "batch"
                                      ? "fm-pill--warn"
                                      : "fm-pill--muted"
                              }`}
                            >
                              {r.status === "retired" ? "retired" : r.scope}
                            </span>
                          </td>
                          <td>
                            <strong>{targetName}</strong>
                            {isEditing ? (
                              <input
                                type="text"
                                aria-label="Edit rule note"
                                placeholder="Note"
                                style={{
                                  minHeight: "30px",
                                  fontSize: "12px",
                                  marginTop: "4px",
                                }}
                                value={editRuleNote}
                                onChange={(e) =>
                                  setEditRuleNote(e.target.value)
                                }
                              />
                            ) : r.note ? (
                              <div
                                style={{ fontSize: "11px", color: "#64748b" }}
                              >
                                {r.note}
                                {r.retiredOn
                                  ? ` · Retired ${formatISTDate(r.retiredOn)}`
                                  : ""}
                              </div>
                            ) : r.retiredOn ? (
                              <div
                                style={{ fontSize: "11px", color: "#64748b" }}
                              >
                                Retired {formatISTDate(r.retiredOn)}
                              </div>
                            ) : null}
                          </td>
                          <td>{catLabel}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {isEditing ? (
                              <input
                                type="date"
                                aria-label="Edit effective date"
                                style={{
                                  minHeight: "30px",
                                  fontSize: "12px",
                                  marginTop: 0,
                                }}
                                value={editRuleDate}
                                onChange={(e) =>
                                  setEditRuleDate(e.target.value)
                                }
                              />
                            ) : (
                              formatISTDate(r.effectiveFrom)
                            )}
                          </td>
                          <td className="is-num">
                            {isEditing ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label="Edit rule amount"
                                style={{
                                  width: "90px",
                                  minHeight: "30px",
                                  fontSize: "12px",
                                  textAlign: "right",
                                  marginTop: 0,
                                }}
                                value={editRuleAmt}
                                onChange={(e) => setEditRuleAmt(e.target.value)}
                              />
                            ) : (
                              <strong>{formatMoneyINR(r.amountPaise)}</strong>
                            )}
                          </td>
                          {canAdmin && (
                            <td className="is-num">
                              {isEditing ? (
                                <div
                                  style={{ display: "inline-flex", gap: "4px" }}
                                >
                                  <button
                                    type="button"
                                    className="sm-btn sm-btn--primary sm-btn--sm"
                                    onClick={() => {
                                      const parsed =
                                        parseMoneyRupees(editRuleAmt);
                                      if (
                                        editRuleAmt.trim() &&
                                        parsed.ok &&
                                        isValidCalendarDate(editRuleDate)
                                      ) {
                                        store.updateFeeRule(r.id, {
                                          amountPaise: parsed.value,
                                          effectiveFrom:
                                            editRuleDate || r.effectiveFrom,
                                          note: editRuleNote,
                                        });
                                        setEditingRuleId(null);
                                      } else
                                        store.showToast(
                                          "Enter a valid fee and effective date.",
                                        );
                                    }}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="sm-btn sm-btn--secondary sm-btn--sm"
                                    onClick={() => setEditingRuleId(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : r.status === "active" ? (
                                <div
                                  style={{ display: "inline-flex", gap: "4px" }}
                                >
                                  <button
                                    type="button"
                                    className="sm-icon-btn"
                                    aria-label={`Edit rule for ${targetName}`}
                                    onClick={() => {
                                      setEditingRuleId(r.id);
                                      setEditRuleAmt(
                                        formatMoneyINR(r.amountPaise).replace(
                                          /[₹,]/g,
                                          "",
                                        ),
                                      );
                                      setEditRuleDate(r.effectiveFrom);
                                      setEditRuleNote(r.note ?? "");
                                    }}
                                  >
                                    <Pencil size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    className="sm-icon-btn"
                                    aria-label={`Retire rule for ${targetName}`}
                                    onClick={() => store.retireFeeRule(r.id)}
                                  >
                                    <Archive size={14} />
                                  </button>
                                </div>
                              ) : (
                                <span
                                  style={{ fontSize: "11px", color: "#94a3b8" }}
                                >
                                  Retired
                                </span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="fm-grid-2">
              <div className="sm-field-stack">
                {canAdmin && (
                  <section className="panel fm-card">
                    <div className="fm-card-head">
                      <h3>Add fee rule / effective-dated revision</h3>
                    </div>
                    <div className="fm-grid-equal">
                      <div className="sm-field">
                        <label htmlFor="fr-scope">Applies to</label>
                        <select
                          id="fr-scope"
                          value={ruleScope}
                          onChange={(e) => {
                            const next = e.target.value as FeeRuleScope;
                            setRuleScope(next);
                            if (next === "class")
                              setRuleTarget(store.classes[0]?.id ?? "");
                            else if (next === "batch")
                              setRuleTarget(store.batches[0]?.id ?? "");
                            else setRuleTarget(activeStudents[0]?.id ?? "");
                          }}
                        >
                          <option value="class">Class default</option>
                          <option value="batch">Batch override</option>
                          <option value="student">
                            Individual student agreement
                          </option>
                        </select>
                      </div>
                      <div className="sm-field">
                        <label htmlFor="fr-target">Target</label>
                        <select
                          id="fr-target"
                          value={ruleTarget}
                          onChange={(e) => setRuleTarget(e.target.value)}
                        >
                          {targetOptions.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm-field">
                        <label htmlFor="fr-cat">Fee category</label>
                        <select
                          id="fr-cat"
                          value={ruleCat}
                          onChange={(e) => setRuleCat(e.target.value)}
                        >
                          {store.feeCategories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm-field">
                        <label htmlFor="fr-amt">Amount (₹)</label>
                        <input
                          id="fr-amt"
                          type="text"
                          inputMode="decimal"
                          placeholder="e.g. 3200"
                          value={ruleAmt}
                          onChange={(e) => setRuleAmt(e.target.value)}
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="fr-date">Effective from</label>
                        <input
                          id="fr-date"
                          type="date"
                          value={ruleDate}
                          onChange={(e) => setRuleDate(e.target.value)}
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="fr-note">
                          Revision note (optional)
                        </label>
                        <input
                          id="fr-note"
                          type="text"
                          placeholder="e.g. New session revision"
                          value={ruleNote}
                          onChange={(e) => setRuleNote(e.target.value)}
                        />
                      </div>
                    </div>
                    <div style={{ marginTop: "12px" }}>
                      <button
                        type="button"
                        className="sm-btn sm-btn--primary sm-btn--sm"
                        disabled={!ruleAmt.trim()}
                        onClick={handleSaveRule}
                      >
                        <Plus size={15} /> Save fee revision
                      </button>
                    </div>
                  </section>
                )}
              </div>

              <div className="sm-field-stack">
                {/* Billing Cycle & Live First-Month Calculator */}
                <section className="panel fm-card">
                  <div className="fm-card-head">
                    <div>
                      <h3>
                        <Calculator
                          size={16}
                          style={{ verticalAlign: "-2px", marginRight: 6 }}
                        />
                        Billing cycle &amp; joining calculator
                      </h3>
                      <p className="fm-card-sub">
                        Configure pro-rata, next-month start, and free last N
                        days.
                      </p>
                    </div>
                  </div>
                  <div className="sm-field-stack">
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="bs-cycle">Cycle</label>
                        <select
                          id="bs-cycle"
                          disabled={!canAdmin}
                          value={store.billingSettings.cycle}
                          onChange={(e) =>
                            store.updateBillingSettings({
                              ...store.billingSettings,
                              cycle: e.target.value as
                                "calendar_month" | "anniversary",
                            })
                          }
                        >
                          <option value="calendar_month">Calendar month</option>
                          <option value="anniversary">
                            Admission anniversary
                          </option>
                        </select>
                      </div>
                      <div className="sm-field">
                        <label htmlFor="bs-first">First month</label>
                        <select
                          id="bs-first"
                          disabled={!canAdmin}
                          value={store.billingSettings.firstMonthMode}
                          onChange={(e) =>
                            store.updateBillingSettings({
                              ...store.billingSettings,
                              firstMonthMode: e.target.value as
                                "full" | "pro_rata" | "next_month",
                            })
                          }
                        >
                          <option value="full">Full month</option>
                          <option value="pro_rata">Pro-rata days</option>
                          <option value="next_month">Start next month</option>
                        </select>
                      </div>
                    </div>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="bs-free">
                          Free joining last N days
                        </label>
                        <input
                          id="bs-free"
                          type="number"
                          min={0}
                          max={28}
                          disabled={!canAdmin}
                          value={store.billingSettings.freeLastNDays}
                          onChange={(e) =>
                            store.updateBillingSettings({
                              ...store.billingSettings,
                              freeLastNDays: Math.max(
                                0,
                                Math.min(28, Number(e.target.value) || 0),
                              ),
                            })
                          }
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="bs-adv">
                          Advance discount (3+ mo %)
                        </label>
                        <input
                          id="bs-adv"
                          type="number"
                          min={0}
                          max={50}
                          disabled={!canAdmin}
                          value={store.billingSettings.advanceDiscountBps / 100}
                          step="0.01"
                          onChange={(e) => {
                            const parsed = parsePercentToBps(
                              e.target.value || "0",
                            );
                            if (parsed.ok && parsed.value <= 5000)
                              store.updateBillingSettings({
                                ...store.billingSettings,
                                advanceDiscountBps: parsed.value,
                              });
                          }}
                        />
                      </div>
                    </div>

                    <hr style={{ border: 0, borderTop: "1px solid #e2e8f0" }} />
                    <p
                      style={{
                        fontSize: "12px",
                        fontWeight: 600,
                        color: "#334155",
                        margin: 0,
                      }}
                    >
                      Try joining calculation preview
                    </p>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="cp-join">Join date</label>
                        <input
                          id="cp-join"
                          type="date"
                          value={calcJoinDate}
                          onChange={(e) => setCalcJoinDate(e.target.value)}
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="cp-mo">Monthly (₹)</label>
                        <input
                          id="cp-mo"
                          type="text"
                          inputMode="decimal"
                          value={calcMonthly}
                          onChange={(e) => setCalcMonthly(e.target.value)}
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="cp-reg">Reg (₹)</label>
                        <input
                          id="cp-reg"
                          type="text"
                          inputMode="decimal"
                          value={calcReg}
                          onChange={(e) => setCalcReg(e.target.value)}
                        />
                      </div>
                    </div>

                    {!joinPreview ? (
                      <p role="alert">
                        Enter a valid joining date and fee amounts.
                      </p>
                    ) : (
                      <div className="fm-calc-box" role="status">
                        <div className="fm-calc-row">
                          <span>Registration fee</span>
                          <strong>
                            {formatMoneyINR(joinPreview.registrationFeePaise)}
                          </strong>
                        </div>
                        <div className="fm-calc-row">
                          <span>
                            First-month tuition (
                            {joinPreview.appliedRule.replaceAll("_", " ")})
                          </span>
                          <strong>
                            {formatMoneyINR(joinPreview.firstMonthTuitionPaise)}
                          </strong>
                        </div>
                        <div className="fm-calc-row">
                          <span>Monthly billing starts</span>
                          <strong>
                            {formatISTDate(joinPreview.monthlyStartsOn)}
                          </strong>
                        </div>
                        <div className="fm-calc-row is-total">
                          <span>Due on joining</span>
                          <span>
                            {formatMoneyINR(joinPreview.totalDueOnJoiningPaise)}
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: "11.5px" }}>
                          {joinPreview.explanation}
                        </p>
                      </div>
                    )}
                  </div>
                </section>

                {/* Fee categories */}
                <section className="panel fm-card">
                  <div className="fm-card-head">
                    <h3>Fee categories</h3>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "6px",
                      marginBottom: "10px",
                    }}
                  >
                    {store.feeCategories.map((c) => (
                      <span key={c.id} className="fm-pill fm-pill--muted">
                        {c.name} · {c.frequency.replace("_", "-")}
                      </span>
                    ))}
                  </div>
                  {canAdmin && (
                    <div
                      style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}
                    >
                      <input
                        type="text"
                        aria-label="New category name"
                        placeholder="Custom category (e.g. Lab fee)"
                        style={{
                          flex: 1,
                          minWidth: "150px",
                          minHeight: "36px",
                          marginTop: 0,
                        }}
                        value={catName}
                        onChange={(e) => setCatName(e.target.value)}
                      />
                      <select
                        aria-label="Category frequency"
                        style={{ minHeight: "36px", marginTop: 0 }}
                        value={catFreq}
                        onChange={(e) =>
                          setCatFreq(e.target.value as FeeCategory["frequency"])
                        }
                      >
                        <option value="monthly">Monthly</option>
                        <option value="one_time">One-time</option>
                        <option value="occasional">Occasional</option>
                      </select>
                      <button
                        type="button"
                        className="sm-btn sm-btn--secondary sm-btn--sm"
                        onClick={() => {
                          store.addFeeCategory(catName, catFreq);
                          setCatName("");
                        }}
                      >
                        <Plus size={14} /> Add
                      </button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}

        {tab === "concessions" && (
          <div className="fm-grid-2">
            <div className="sm-field-stack">
              {/* Pending sibling suggestions */}
              <section className="panel fm-card">
                <div className="fm-card-head">
                  <div>
                    <h2>
                      <Sparkles
                        size={16}
                        style={{
                          verticalAlign: "-2px",
                          marginRight: 6,
                          color: "#2563eb",
                        }}
                      />
                      Discounts &amp; scholarships
                    </h2>
                    <p className="fm-card-sub">
                      Sibling suggestions always require explicit Admin
                      approval. Overlapping discounts are prevented.
                    </p>
                  </div>
                </div>
                <div className="fm-charge-list">
                  {store.concessions.map((c) => {
                    const stu = store.students.find(
                      (s) => s.id === c.studentId,
                    );
                    return (
                      <div key={c.id} className="fm-charge-row">
                        <div>
                          <strong>
                            {stu?.name ?? c.studentId} — {c.label}
                          </strong>
                          <div className="fm-charge-meta">
                            <span
                              className={`fm-pill ${
                                c.status === "active"
                                  ? "fm-pill--ok"
                                  : c.status === "pending_approval"
                                    ? "fm-pill--warn"
                                    : "fm-pill--muted"
                              }`}
                            >
                              {c.status.replace("_", " ")}
                            </span>
                            <span>
                              {formatISTDate(c.effectiveFrom)}
                              {c.expiresOn
                                ? ` to ${formatISTDate(c.expiresOn)}`
                                : " (permanent)"}
                            </span>
                          </div>
                          <p
                            style={{
                              fontSize: "12px",
                              color: "#475569",
                              margin: "4px 0 0",
                            }}
                          >
                            {c.reason}
                          </p>
                        </div>
                        {canAdmin && c.status === "pending_approval" && (
                          <button
                            type="button"
                            className="sm-btn sm-btn--primary sm-btn--sm"
                            onClick={() => store.approveConcession(c.id)}
                          >
                            Approve
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Active waivers history */}
              <section className="panel fm-card">
                <div className="fm-card-head">
                  <div>
                    <h3>Selected-month waivers</h3>
                    <p className="fm-card-sub">
                      Replaces a separate fee-freeze module — original charges
                      stay preserved and fully waived months incur zero late
                      fees.
                    </p>
                  </div>
                </div>
                <div className="fm-table-wrap">
                  <table className="fm-table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Month</th>
                        <th>Reason</th>
                        <th className="is-num">Waived</th>
                      </tr>
                    </thead>
                    <tbody>
                      {store.waivers.map((w) => {
                        const stu = store.students.find(
                          (s) => s.id === w.studentId,
                        );
                        return (
                          <tr key={w.id}>
                            <td>{stu?.name ?? w.studentId}</td>
                            <td>{formatMonthLabel(w.periodMonth)}</td>
                            <td>
                              {WAIVER_REASON_LABELS[w.reasonCode]} —{" "}
                              {w.reasonNote}
                            </td>
                            <td className="is-num">
                              <strong>{formatMoneyINR(w.amountPaise)}</strong>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            {canAdmin ? (
              <div className="sm-field-stack">
                <section className="panel fm-card">
                  <div className="fm-card-head">
                    <h3>
                      <Percent
                        size={15}
                        style={{ verticalAlign: "-2px", marginRight: 6 }}
                      />
                      Add discount / scholarship
                    </h3>
                  </div>
                  <div className="sm-field-stack">
                    <div className="sm-field">
                      <label htmlFor="con-stu">Student</label>
                      <select
                        id="con-stu"
                        value={conStudent}
                        onChange={(e) => setConStudent(e.target.value)}
                      >
                        {activeStudents.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.student_id})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="con-kind">Type</label>
                        <select
                          id="con-kind"
                          value={conKind}
                          onChange={(e) =>
                            setConKind(e.target.value as ConcessionKind)
                          }
                        >
                          <option value="fixed">Fixed ₹</option>
                          <option value="percent">Percentage %</option>
                          <option value="full_scholarship">
                            Full scholarship
                          </option>
                        </select>
                      </div>
                      {conKind !== "full_scholarship" && (
                        <div className="sm-field">
                          <label htmlFor="con-val">
                            {conKind === "fixed" ? "Amount (₹)" : "Percent (%)"}
                          </label>
                          <input
                            id="con-val"
                            type="text"
                            inputMode="decimal"
                            value={conValue}
                            onChange={(e) => setConValue(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="con-cat">Category</label>
                        <select
                          id="con-cat"
                          value={conCat}
                          onChange={(e) => setConCat(e.target.value)}
                        >
                          <option value="all">All fees</option>
                          {store.feeCategories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm-field">
                        <label htmlFor="con-lbl">Label (optional)</label>
                        <input
                          id="con-lbl"
                          type="text"
                          placeholder="e.g. Merit concession"
                          value={conLabel}
                          onChange={(e) => setConLabel(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="con-from">Effective from</label>
                        <input
                          id="con-from"
                          type="date"
                          value={conFrom}
                          onChange={(e) => setConFrom(e.target.value)}
                        />
                      </div>
                      <div className="sm-field">
                        <label htmlFor="con-exp">Expiry (optional)</label>
                        <input
                          id="con-exp"
                          type="date"
                          value={conExpires}
                          onChange={(e) => setConExpires(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="sm-field">
                      <label htmlFor="con-rsn">Reason *</label>
                      <input
                        id="con-rsn"
                        type="text"
                        placeholder="Mandatory approval reason"
                        value={conReason}
                        onChange={(e) => setConReason(e.target.value)}
                      />
                    </div>
                    {conErr && (
                      <p className="sm-field-error" role="alert">
                        {conErr}
                      </p>
                    )}
                    <button
                      type="button"
                      className="sm-btn sm-btn--primary sm-btn--sm"
                      onClick={handleAddConcession}
                    >
                      Save concession
                    </button>
                  </div>
                </section>

                <section className="panel fm-card">
                  <div className="fm-card-head">
                    <h3>Apply month waiver</h3>
                  </div>
                  <div className="sm-field-stack">
                    <div className="sm-field">
                      <label htmlFor="wav-stu">Student</label>
                      <select
                        id="wav-stu"
                        value={wavStudent}
                        onChange={(e) => {
                          setWavStudent(e.target.value);
                          setWavChargeId("");
                        }}
                      >
                        {activeStudents.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.student_id})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm-field">
                      <label htmlFor="wav-chg">Fee month</label>
                      <select
                        id="wav-chg"
                        value={wavChargeId || wavCharges[0]?.id || ""}
                        onChange={(e) => setWavChargeId(e.target.value)}
                      >
                        {wavCharges.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.description} (
                            {formatMoneyINR(waivablePrincipal(c))})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm-field-row">
                      <div className="sm-field">
                        <label htmlFor="wav-kind">Waiver type</label>
                        <select
                          id="wav-kind"
                          value={wavKind}
                          onChange={(e) =>
                            setWavKind(e.target.value as "full" | "partial")
                          }
                        >
                          <option value="full">Full month waiver</option>
                          <option value="partial">Partial waiver</option>
                        </select>
                      </div>
                      {wavKind === "partial" && (
                        <div className="sm-field">
                          <label htmlFor="wav-amt">Amount (₹)</label>
                          <input
                            id="wav-amt"
                            type="text"
                            inputMode="decimal"
                            value={wavAmt}
                            onChange={(e) => setWavAmt(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                    <div className="sm-field">
                      <label htmlFor="wav-code">Reason category</label>
                      <select
                        id="wav-code"
                        value={wavCode}
                        onChange={(e) =>
                          setWavCode(e.target.value as WaiverReasonCode)
                        }
                      >
                        {Object.entries(WAIVER_REASON_LABELS).map(
                          ([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                    <div className="sm-field">
                      <label htmlFor="wav-note">Mandatory reason note *</label>
                      <input
                        id="wav-note"
                        type="text"
                        placeholder="e.g. Exam pause approved by head coach"
                        value={wavNote}
                        onChange={(e) => setWavNote(e.target.value)}
                      />
                    </div>
                    {wavErr && (
                      <p className="sm-field-error" role="alert">
                        {wavErr}
                      </p>
                    )}
                    <button
                      type="button"
                      className="sm-btn sm-btn--primary sm-btn--sm"
                      onClick={handleApplyWaiver}
                    >
                      Approve waiver
                    </button>
                  </div>
                </section>
              </div>
            ) : (
              <section className="panel fm-card">
                <p className="fm-card-sub">
                  Only Institute Admin can approve discounts, scholarships or
                  selected-month waivers.
                </p>
              </section>
            )}
          </div>
        )}

        {tab === "late" && (
          <section className="panel fm-card" style={{ maxWidth: "700px" }}>
            <div className="fm-card-head">
              <div>
                <h2>Late fee policy</h2>
                <p className="fm-card-sub">
                  Default is <strong>OFF</strong>. Non-compounding only, and
                  never applied to fully waived months.
                </p>
              </div>
              <span
                className={`fm-pill ${store.lateFeePolicy.enabled ? "fm-pill--warn" : "fm-pill--muted"}`}
              >
                {store.lateFeePolicy.enabled ? "Enabled" : "Off (default)"}
              </span>
            </div>

            <div className="sm-field-stack">
              <label className="sm-confirm-check sm-inline-check">
                <input
                  type="checkbox"
                  disabled={!canAdmin}
                  checked={store.lateFeePolicy.enabled}
                  onChange={(e) =>
                    store.updateLateFeePolicy({
                      ...store.lateFeePolicy,
                      enabled: e.target.checked,
                    })
                  }
                />
                <span>
                  Enable late fees on overdue balances (live preview across all
                  screens)
                </span>
              </label>

              <div className="sm-field-row">
                <div className="sm-field">
                  <label htmlFor="lf-day">Monthly due day (1–28)</label>
                  <input
                    id="lf-day"
                    type="number"
                    min={1}
                    max={28}
                    disabled={!canAdmin}
                    value={store.lateFeePolicy.dueDay}
                    onChange={(e) =>
                      store.updateLateFeePolicy({
                        ...store.lateFeePolicy,
                        dueDay: Math.max(
                          1,
                          Math.min(28, Number(e.target.value) || 10),
                        ),
                      })
                    }
                  />
                </div>
                <div className="sm-field">
                  <label htmlFor="lf-grace">Grace period (days)</label>
                  <input
                    id="lf-grace"
                    type="number"
                    min={0}
                    max={30}
                    disabled={!canAdmin}
                    value={store.lateFeePolicy.graceDays}
                    onChange={(e) =>
                      store.updateLateFeePolicy({
                        ...store.lateFeePolicy,
                        graceDays: Math.max(
                          0,
                          Math.min(30, Number(e.target.value) || 0),
                        ),
                      })
                    }
                  />
                </div>
              </div>

              <div className="sm-field-row">
                <div className="sm-field">
                  <label htmlFor="lf-mode">Calculation mode</label>
                  <select
                    id="lf-mode"
                    disabled={!canAdmin}
                    value={store.lateFeePolicy.mode}
                    onChange={(e) =>
                      store.updateLateFeePolicy({
                        ...store.lateFeePolicy,
                        mode: e.target.value as "fixed" | "daily",
                      })
                    }
                  >
                    <option value="fixed">Fixed per overdue month</option>
                    <option value="daily">Daily rate (non-compounding)</option>
                  </select>
                </div>
                <div className="sm-field">
                  <label htmlFor="lf-amt">Amount / daily rate (₹)</label>
                  <input
                    id="lf-amt"
                    type="number"
                    min={0}
                    disabled={!canAdmin}
                    step="0.01"
                    value={formatMoneyINR(
                      store.lateFeePolicy.amountPaise,
                    ).replace(/[₹,]/g, "")}
                    onChange={(e) => {
                      const parsed = parseMoneyRupees(e.target.value);
                      if (parsed.ok)
                        store.updateLateFeePolicy({
                          ...store.lateFeePolicy,
                          amountPaise: parsed.value,
                        });
                    }}
                  />
                </div>
                <div className="sm-field">
                  <label htmlFor="lf-cap">Maximum cap (₹)</label>
                  <input
                    id="lf-cap"
                    type="number"
                    min={0}
                    disabled={!canAdmin}
                    step="0.01"
                    value={formatMoneyINR(
                      store.lateFeePolicy.maxCapPaise,
                    ).replace(/[₹,]/g, "")}
                    onChange={(e) => {
                      const parsed = parseMoneyRupees(e.target.value);
                      if (parsed.ok)
                        store.updateLateFeePolicy({
                          ...store.lateFeePolicy,
                          maxCapPaise: parsed.value,
                        });
                    }}
                  />
                </div>
              </div>

              <label className="sm-confirm-check sm-inline-check">
                <input
                  type="checkbox"
                  disabled={!canAdmin}
                  checked={store.lateFeePolicy.applyOnPartialBalance}
                  onChange={(e) =>
                    store.updateLateFeePolicy({
                      ...store.lateFeePolicy,
                      applyOnPartialBalance: e.target.checked,
                    })
                  }
                />
                <span>Apply late fee to partially outstanding balances</span>
              </label>

              <div className="fm-calc-box">
                <div className="fm-calc-row">
                  <span>Current overdue late fee total across institute</span>
                  <strong>{formatMoneyINR(totals.overdueLateFeesPaise)}</strong>
                </div>
                <p style={{ margin: 0, fontSize: "11.5px" }}>
                  No compounding. Fully waived months (e.g. Diya Nair&apos;s Nov
                  2026 medical waiver) always incur ₹0 late fee.
                </p>
              </div>
            </div>
          </section>
        )}

        {tab === "features" && (
          <section className="panel fm-card" style={{ maxWidth: "740px" }}>
            <div className="fm-card-head">
              <div>
                <h2>
                  <Settings2
                    size={16}
                    style={{ verticalAlign: "-2px", marginRight: 6 }}
                  />
                  Configurable feature eligibility
                </h2>
                <p className="fm-card-sub">
                  Pricing and plan assignments are intentionally deferred until
                  product completion. Toggle features here without changing any
                  pricing or subscription limits.
                </p>
              </div>
            </div>
            <div className="fm-charge-list">
              {FEATURE_LABELS.map((item) => (
                <label
                  key={item.key}
                  className="fm-charge-row"
                  style={{ cursor: canAdmin ? "pointer" : "default" }}
                >
                  <div>
                    <strong>{item.label}</strong>
                    <div className="fm-charge-meta">{item.note}</div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canAdmin}
                    checked={store.features[item.key]}
                    onChange={(e) =>
                      store.setFeatureFlag(item.key, e.target.checked)
                    }
                  />
                </label>
              ))}
            </div>
          </section>
        )}

        {printPayment && (
          <ReceiptPrintPreview
            payment={printPayment}
            features={store.features}
            replacementReceiptNo={
              printPayment.replacedByPaymentId
                ? store.payments.find(
                    (x) => x.id === printPayment.replacedByPaymentId,
                  )?.receiptNo
                : undefined
            }
            onClose={() => setPrintPayment(null)}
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
