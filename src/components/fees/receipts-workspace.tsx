"use client";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  buildStudentStatement,
  deriveStudentAccount,
  formatISTDate,
  formatISTDateTime,
  formatMoneyINR,
  parseMoneyRupees,
  sortPaymentsNewestFirst,
} from "@/lib/fee-math";
import {
  PAYMENT_METHODS,
  type PaymentMethod,
  type PaymentRecord,
} from "@/lib/fee-types";
import { PROTOTYPE_INSTITUTE } from "@/lib/student-prototype";
import { todayInKolkata } from "@/lib/student-types";
import { usePrototypeStore } from "@/components/prototype/prototype-store";
import { StudentShell } from "@/components/students/student-shell";
import { ReceiptPrintPreview, StatementPrintPreview } from "./receipt-print";
import "@/components/students/students.css";
import "./fees.css";

type HubTab = "receipts" | "corrections" | "refunds" | "statement";

export function ReceiptsAndLedgerWorkspace() {
  const store = usePrototypeStore();
  const canAdmin = store.role === "admin";
  const today = todayInKolkata();

  const statementId = useSearchParams().get("statement");
  const selected = store.students.find((s) => s.id === statementId);
  const [tab, setTab] = useState<HubTab>(selected ? "statement" : "receipts");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "completed" | "cancelled"
  >("all");
  const [printPayment, setPrintPayment] = useState<PaymentRecord | null>(null);

  // Reversal / correction modal
  const [modalPayment, setModalPayment] = useState<PaymentRecord | null>(null);
  const [modalReqId, setModalReqId] = useState<string | undefined>(undefined);
  const [modalReason, setModalReason] = useState("");
  const [modalErr, setModalErr] = useState("");

  // Refunds state
  const [refundStudentId, setRefundStudentId] = useState("proto-stu-0004");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("UPI");
  const [refundRef, setRefundRef] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundErr, setRefundErr] = useState("");

  // Statement state
  const [stmtStudentId, setStmtStudentId] = useState(
    selected?.id ?? "proto-stu-0001",
  );
  const [stmtFrom, setStmtFrom] = useState("2026-10-01");
  const [stmtTo, setStmtTo] = useState(
    today > "2027-01-31" ? today : "2027-01-31",
  );
  const [printStmt, setPrintStmt] = useState(false);

  const invalidRange = !stmtFrom || !stmtTo || stmtFrom > stmtTo;
  const filteredPayments = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortPaymentsNewestFirst(store.payments).filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.receiptNo.toLowerCase().includes(q) ||
        p.snapshot.studentName.toLowerCase().includes(q) ||
        p.snapshot.studentCode.toLowerCase().includes(q)
      );
    });
  }, [store.payments, query, statusFilter]);

  const refundAccount = useMemo(
    () =>
      deriveStudentAccount(
        refundStudentId,
        store.charges,
        store.payments,
        store.refunds,
        today,
        store.lateFeePolicy,
      ),
    [
      refundStudentId,
      store.charges,
      store.payments,
      store.refunds,
      today,
      store.lateFeePolicy,
    ],
  );
  const parsedRefund = parseMoneyRupees(refundAmount);
  const refundAfterPreview =
    parsedRefund.ok && parsedRefund.value > 0
      ? refundAccount.creditBalancePaise - parsedRefund.value
      : refundAccount.creditBalancePaise;

  const stmtStudent =
    store.students.find((s) => s.id === stmtStudentId) ?? store.students[0];
  const stmtBatch = stmtStudent
    ? store.batchMap.get(stmtStudent.batch_id)
    : undefined;
  const statement = useMemo(
    () =>
      stmtStudent
        ? buildStudentStatement(
            stmtStudent.id,
            stmtFrom,
            stmtTo,
            store.charges,
            store.payments,
            store.refunds,
            today,
            store.lateFeePolicy,
            { redactSensitiveNotes: false },
          )
        : null,
    [
      stmtStudent,
      stmtFrom,
      stmtTo,
      store.charges,
      store.payments,
      store.refunds,
      today,
      store.lateFeePolicy,
    ],
  );
  const statementForPrint = useMemo(
    () =>
      stmtStudent
        ? buildStudentStatement(
            stmtStudent.id,
            stmtFrom,
            stmtTo,
            store.charges,
            store.payments,
            store.refunds,
            today,
            store.lateFeePolicy,
            { redactSensitiveNotes: true },
          )
        : null,
    [
      stmtStudent,
      stmtFrom,
      stmtTo,
      store.charges,
      store.payments,
      store.refunds,
      today,
      store.lateFeePolicy,
    ],
  );

  const creditStudents = useMemo(() => {
    return store.students
      .filter((s) => s.active)
      .map((s) => ({
        student: s,
        acct: deriveStudentAccount(
          s.id,
          store.charges,
          store.payments,
          store.refunds,
          today,
          store.lateFeePolicy,
        ),
      }))
      .filter(
        (x) =>
          x.acct.creditBalancePaise > 0 || x.acct.futureAllocatedPaidPaise > 0,
      );
  }, [
    store.students,
    store.charges,
    store.payments,
    store.refunds,
    today,
    store.lateFeePolicy,
  ]);

  function submitRefund() {
    setRefundErr("");
    if (!parsedRefund.ok || parsedRefund.value <= 0) {
      setRefundErr("Enter a valid positive refund amount.");
      return;
    }
    const res = store.issueRefund({
      studentId: refundStudentId,
      amountPaise: parsedRefund.value,
      method: refundMethod,
      reference: refundRef,
      reason: refundReason,
    });
    if (!res.ok) setRefundErr(res.error);
    else {
      setRefundAmount("");
      setRefundRef("");
      setRefundReason("");
    }
  }

  return (
    <StudentShell
      activeSection="receipts"
      institute={PROTOTYPE_INSTITUTE}
      role={store.role}
      onRoleChange={store.setRole}
    >
      <div className="fm-page-pad">
        <div className="sm-page-head">
          <div className="sm-page-title-block">
            <h1>Receipts &amp; Ledger</h1>
            <p className="fm-subtitle">
              Immutable receipt history (A4, A5, 80mm), correction requests,
              Admin reversals, advance refunds and printable fee statements.
            </p>
          </div>
        </div>

        <div className="panel fm-tabs-bar">
          <div
            className="fm-tabs-scroll"
            role="tablist"
            aria-label="Receipt and ledger sections"
          >
            {(
              [
                ["receipts", "Receipts"],
                ["corrections", "Correction Requests"],
                ["refunds", "Advance & Refunds"],
                ["statement", "Student Fee Statement"],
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
        </div>

        {tab === "receipts" && (
          <section className="panel fm-card">
            <div className="fm-toolbar">
              <div
                className="sm-search-box"
                style={{ flex: 1, minWidth: "180px" }}
              >
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search receipts"
                  placeholder="Receipt no, student name or ID"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <select
                aria-label="Filter receipt status"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as typeof statusFilter)
                }
              >
                <option value="all">All statuses</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div className="fm-table-wrap">
              <table className="fm-table">
                <thead>
                  <tr>
                    <th>Receipt No</th>
                    <th>Student</th>
                    <th>Date / Time</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th className="is-num">Amount</th>
                    <th className="is-num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPayments.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.receiptNo}</strong>
                        {p.replacesPaymentId && (
                          <div style={{ fontSize: "11px", color: "#1d4ed8" }}>
                            Replacement receipt
                          </div>
                        )}
                      </td>
                      <td>
                        {p.snapshot.studentName}
                        <div style={{ fontSize: "11px", color: "#64748b" }}>
                          {p.snapshot.studentCode} · {p.snapshot.batchName}
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {formatISTDateTime(p.paidAtIso)}
                      </td>
                      <td>
                        {p.splits.map((s) => s.method).join(" + ") ||
                          "Student credit"}
                      </td>
                      <td>
                        <span
                          className={`fm-pill ${p.status === "completed" ? "fm-pill--ok" : "fm-pill--danger"}`}
                        >
                          {p.status === "completed" ? "Completed" : "Cancelled"}
                        </span>
                      </td>
                      <td className="is-num">
                        <strong>{formatMoneyINR(p.totalReceivedPaise)}</strong>
                      </td>
                      <td className="is-num">
                        <div style={{ display: "inline-flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="sm-btn sm-btn--secondary sm-btn--sm"
                            onClick={() => setPrintPayment(p)}
                          >
                            <Printer size={13} /> Reprint
                          </button>
                          {p.status === "completed" && (
                            <button
                              type="button"
                              className="sm-btn sm-btn--ghost-danger sm-btn--sm"
                              onClick={() => {
                                setModalPayment(p);
                                setModalReqId(undefined);
                                setModalReason("");
                                setModalErr("");
                              }}
                            >
                              <RotateCcw size={13} />{" "}
                              {canAdmin ? "Reverse" : "Request fix"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "corrections" && (
          <section className="panel fm-card">
            <div className="fm-card-head">
              <div>
                <h2>Payment correction requests</h2>
                <p className="fm-card-sub">
                  Completed payments are never edited or deleted. Accountants
                  request corrections; only Admin can reverse and issue a
                  replacement receipt number.
                </p>
              </div>
            </div>
            {!store.correctionRequests.length ? (
              <p className="fm-card-sub">No correction requests yet.</p>
            ) : (
              <div className="fm-charge-list">
                {store.correctionRequests.map((req) => {
                  const pay = store.payments.find(
                    (p) => p.id === req.paymentId,
                  );
                  return (
                    <div key={req.id} className="fm-charge-row">
                      <div>
                        <strong>{req.receiptNo}</strong> · Requested by{" "}
                        {req.requestedBy}
                        <div className="fm-charge-meta">
                          <span
                            className={`fm-pill ${
                              req.status === "pending"
                                ? "fm-pill--warn"
                                : req.status === "approved_reversed"
                                  ? "fm-pill--ok"
                                  : "fm-pill--muted"
                            }`}
                          >
                            {req.status.replaceAll("_", " ")}
                          </span>
                          <span>{formatISTDateTime(req.requestedAt)}</span>
                        </div>
                        <p style={{ fontSize: "12.5px", margin: "4px 0 0" }}>
                          {req.reason}
                        </p>
                        {req.resolutionNote && (
                          <p
                            style={{
                              fontSize: "11.5px",
                              color: "#64748b",
                              margin: "2px 0 0",
                            }}
                          >
                            Resolution: {req.resolutionNote}
                          </p>
                        )}
                      </div>
                      {canAdmin && req.status === "pending" && pay && (
                        <div
                          style={{
                            display: "flex",
                            gap: "6px",
                            flexWrap: "wrap",
                          }}
                        >
                          <button
                            type="button"
                            className="sm-btn sm-btn--danger sm-btn--sm"
                            onClick={() => {
                              setModalPayment(pay);
                              setModalReqId(req.id);
                              setModalReason(req.reason);
                              setModalErr("");
                            }}
                          >
                            Approve &amp; reverse
                          </button>
                          <button
                            type="button"
                            className="sm-btn sm-btn--secondary sm-btn--sm"
                            onClick={() =>
                              store.rejectCorrectionRequest(
                                req.id,
                                "Declined after review",
                              )
                            }
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "refunds" && (
          <div className="fm-grid-2">
            <div className="sm-field-stack">
              <section className="panel fm-card">
                <div className="fm-card-head">
                  <div>
                    <h2>Future allocated vs refundable credit</h2>
                    <p className="fm-card-sub">
                      Only unallocated student credit can be refunded without
                      reversing a receipt. Prevents double counting.
                    </p>
                  </div>
                </div>
                <div className="fm-table-wrap">
                  <table className="fm-table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th className="is-num">Future allocated</th>
                        <th className="is-num">Refundable credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {creditStudents.map(({ student, acct }) => (
                        <tr key={student.id}>
                          <td>
                            <strong>{student.name}</strong>
                            <div style={{ fontSize: "11px", color: "#64748b" }}>
                              {student.student_id}
                            </div>
                          </td>
                          <td className="is-num">
                            {formatMoneyINR(acct.futureAllocatedPaidPaise)}
                          </td>
                          <td
                            className="is-num"
                            style={{ color: "#047857", fontWeight: 700 }}
                          >
                            {formatMoneyINR(acct.creditBalancePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel fm-card">
                <div className="fm-card-head">
                  <h3>Refund history</h3>
                </div>
                <div className="fm-table-wrap">
                  <table className="fm-table">
                    <thead>
                      <tr>
                        <th>Refund No</th>
                        <th>Student</th>
                        <th>Reason</th>
                        <th className="is-num">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {store.refunds.map((r) => {
                        const s = store.students.find(
                          (x) => x.id === r.studentId,
                        );
                        return (
                          <tr key={r.id}>
                            <td>
                              <strong>{r.refundNo}</strong>
                              <div
                                style={{ fontSize: "11px", color: "#64748b" }}
                              >
                                {r.refundedOn} · {r.method}
                              </div>
                            </td>
                            <td>{s?.name ?? r.studentId}</td>
                            <td>{r.reason}</td>
                            <td className="is-num">
                              <strong>{formatMoneyINR(r.amountPaise)}</strong>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <section className="panel fm-card">
              <div className="fm-card-head">
                <h3>Issue credit refund</h3>
              </div>
              {!canAdmin ? (
                <div className="sm-banner sm-banner--info">
                  <ShieldCheck size={16} />
                  <p>Only Institute Admin can issue refunds.</p>
                </div>
              ) : (
                <div className="sm-field-stack">
                  <div className="sm-field">
                    <label htmlFor="rf-stu">Student</label>
                    <select
                      id="rf-stu"
                      value={refundStudentId}
                      onChange={(e) => {
                        setRefundStudentId(e.target.value);
                        setRefundAmount("");
                        setRefundRef("");
                        setRefundReason("");
                        setRefundMethod("UPI");
                        setRefundErr("");
                      }}
                    >
                      {store.students
                        .filter((s) => s.active)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.student_id})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="fm-calc-box">
                    <div className="fm-calc-row">
                      <span>Refundable credit available</span>
                      <strong>
                        {formatMoneyINR(refundAccount.creditBalancePaise)}
                      </strong>
                    </div>
                    <div className="fm-calc-row">
                      <span>Future month advance allocated</span>
                      <strong>
                        {formatMoneyINR(refundAccount.futureAllocatedPaidPaise)}
                      </strong>
                    </div>
                    <div className="fm-calc-row is-total">
                      <span>Resulting credit after refund</span>
                      <span
                        style={{
                          color: refundAfterPreview < 0 ? "#b91c1c" : undefined,
                        }}
                      >
                        {formatMoneyINR(refundAfterPreview)}
                      </span>
                    </div>
                  </div>
                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="rf-amt">Refund amount (₹)</label>
                      <input
                        id="rf-amt"
                        type="text"
                        inputMode="decimal"
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value)}
                      />
                    </div>
                    <div className="sm-field">
                      <label htmlFor="rf-method">Method</label>
                      <select
                        id="rf-method"
                        value={refundMethod}
                        onChange={(e) => {
                          setRefundRef("");
                          setRefundMethod(e.target.value as PaymentMethod);
                        }}
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {refundMethod !== "Cash" && (
                    <div className="sm-field">
                      <label htmlFor="rf-ref">Reference (optional)</label>
                      <input
                        id="rf-ref"
                        type="text"
                        value={refundRef}
                        onChange={(e) => setRefundRef(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="sm-field">
                    <label htmlFor="rf-rsn">Mandatory refund reason *</label>
                    <input
                      id="rf-rsn"
                      type="text"
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                    />
                  </div>
                  {refundErr && (
                    <p className="sm-field-error" role="alert">
                      {refundErr}
                    </p>
                  )}
                  <button
                    type="button"
                    className="sm-btn sm-btn--primary"
                    disabled={
                      refundAfterPreview < 0 ||
                      refundAccount.creditBalancePaise <= 0
                    }
                    onClick={submitRefund}
                  >
                    Confirm refund
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "statement" && stmtStudent && statement && (
          <section className="panel fm-card">
            <div className="fm-stmt-toolbar">
              <div className="sm-field">
                <label htmlFor="st-stu">Student</label>
                <select
                  id="st-stu"
                  aria-label="Select student for statement"
                  value={stmtStudentId}
                  onChange={(e) => setStmtStudentId(e.target.value)}
                >
                  {store.students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.student_id})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm-field">
                <label htmlFor="st-from">From</label>
                <input
                  id="st-from"
                  type="date"
                  aria-label="Statement start date"
                  value={stmtFrom}
                  onChange={(e) => setStmtFrom(e.target.value)}
                />
              </div>
              <div className="sm-field">
                <label htmlFor="st-to">To</label>
                <input
                  id="st-to"
                  type="date"
                  aria-label="Statement end date"
                  value={stmtTo}
                  onChange={(e) => setStmtTo(e.target.value)}
                />
              </div>
              {store.features.studentFeeStatement && (
                <button
                  type="button"
                  className="sm-btn sm-btn--primary"
                  style={{ minHeight: "40px" }}
                  disabled={invalidRange}
                  onClick={() => setPrintStmt(true)}
                >
                  <Printer size={15} /> Print / PDF statement
                </button>
              )}
            </div>
            {invalidRange ? (
              <p role="alert">Choose a valid start and end date.</p>
            ) : (
              <>
                {" "}
                <div className="fm-summary-strip">
                  <div className="fm-mini-stat">
                    <small>Opening balance</small>
                    <strong>
                      {formatMoneyINR(statement.openingBalancePaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Ledger closing balance</small>
                    <strong>
                      {formatMoneyINR(statement.closingBalancePaise)}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Currently payable</small>
                    <strong
                      style={{
                        color:
                          statement.currentPayableNowPaise > 0
                            ? "#b91c1c"
                            : "#047857",
                      }}
                    >
                      {statement.currentPayableNowPaise > 0
                        ? formatMoneyINR(statement.currentPayableNowPaise)
                        : "₹0 (Clear)"}
                    </strong>
                  </div>
                  <div className="fm-mini-stat">
                    <small>Upcoming / Credit</small>
                    <strong>
                      {formatMoneyINR(statement.upcomingChargesPaise)}
                      {statement.creditBalancePaise > 0
                        ? ` · Cr ${formatMoneyINR(statement.creditBalancePaise)}`
                        : ""}
                    </strong>
                  </div>
                </div>
                <div className="fm-table-wrap">
                  <table className="fm-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Particulars</th>
                        <th>Ref</th>
                        <th className="is-num">Charge / Dr</th>
                        <th className="is-num">Paid / Cr</th>
                        <th className="is-num">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {statement.rows.map((r) => (
                        <tr
                          key={r.id}
                          style={
                            r.kind === "opening" || r.kind === "closing"
                              ? { fontWeight: 700, background: "#f8fafc" }
                              : undefined
                          }
                        >
                          <td style={{ whiteSpace: "nowrap" }}>
                            {formatISTDate(r.date)}
                          </td>
                          <td className="fm-wrap-anywhere">{r.label}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {r.ref ?? "—"}
                          </td>
                          <td className="is-num">
                            {r.debitPaise ? formatMoneyINR(r.debitPaise) : "—"}
                          </td>
                          <td className="is-num">
                            {r.creditPaise
                              ? formatMoneyINR(r.creditPaise)
                              : "—"}
                          </td>
                          <td className="is-num">
                            {formatMoneyINR(r.runningBalancePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}{" "}
          </section>
        )}

        {/* Reversal / correction request modal */}
        {modalPayment && (
          <div className="sm-overlay sm-overlay--center" role="presentation">
            <div
              className="sm-confirm-card"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="rev-title"
            >
              <h3 id="rev-title">
                {canAdmin
                  ? `Reverse receipt ${modalPayment.receiptNo}?`
                  : `Request correction for ${modalPayment.receiptNo}`}
              </h3>
              {canAdmin ? (
                <div
                  className="sm-banner sm-banner--warning"
                  style={{ margin: "10px 0" }}
                >
                  <AlertTriangle size={17} />
                  <p>
                    Original receipt will be marked <strong>Cancelled</strong>{" "}
                    and its number will never be reused. Balances recalculate
                    immediately.
                  </p>
                </div>
              ) : (
                <p>
                  Submit a correction request for Admin review. Completed
                  payments cannot be edited or deleted directly.
                </p>
              )}
              <div className="sm-field">
                <label htmlFor="mod-rsn">Mandatory reason *</label>
                <input
                  id="mod-rsn"
                  type="text"
                  placeholder="Describe why reversal/correction is needed"
                  value={modalReason}
                  onChange={(e) => {
                    setModalReason(e.target.value);
                    setModalErr("");
                  }}
                />
              </div>
              {modalErr && (
                <p
                  className="sm-field-error"
                  role="alert"
                  style={{ marginTop: "8px" }}
                >
                  {modalErr}
                </p>
              )}
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => setModalPayment(null)}
                >
                  Cancel
                </button>
                {canAdmin ? (
                  <>
                    <button
                      type="button"
                      className="sm-btn sm-btn--danger"
                      disabled={!modalReason.trim()}
                      onClick={() => {
                        const res = store.reversePayment(
                          modalPayment.id,
                          modalReason,
                          modalReqId,
                        );
                        if (res.ok) setModalPayment(null);
                        else setModalErr(res.error);
                      }}
                    >
                      Reverse receipt
                    </button>
                    <Link
                      href={`/prototype/collect/?student=${modalPayment.studentId}&replaces=${modalPayment.id}`}
                      className="sm-btn sm-btn--primary"
                      onClick={(e) => {
                        const res = store.reversePayment(
                          modalPayment.id,
                          modalReason,
                          modalReqId,
                        );
                        if (!res.ok) {
                          e.preventDefault();
                          setModalErr(res.error);
                          return;
                        }
                        setModalPayment(null);
                      }}
                    >
                      Reverse &amp; collect replacement
                    </Link>
                  </>
                ) : (
                  <button
                    type="button"
                    className="sm-btn sm-btn--primary"
                    disabled={!modalReason.trim()}
                    onClick={() => {
                      if (
                        store.requestCorrection(modalPayment.id, modalReason)
                      ) {
                        setModalPayment(null);
                      }
                    }}
                  >
                    Submit request
                  </button>
                )}
              </div>
            </div>
          </div>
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

        {printStmt && stmtStudent && statementForPrint && (
          <StatementPrintPreview
            institute={PROTOTYPE_INSTITUTE}
            student={stmtStudent}
            classLabel={stmtBatch?.className ?? "General"}
            batchLabel={stmtBatch?.label ?? "Main batch"}
            fromDate={stmtFrom}
            toDate={stmtTo}
            rows={statementForPrint.rows}
            openingPaise={statementForPrint.openingBalancePaise}
            closingPaise={statementForPrint.closingBalancePaise}
            currentPayableNowPaise={statementForPrint.currentPayableNowPaise}
            upcomingChargesPaise={statementForPrint.upcomingChargesPaise}
            creditBalancePaise={statementForPrint.creditBalancePaise}
            onClose={() => setPrintStmt(false)}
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
