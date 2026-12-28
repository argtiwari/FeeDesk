"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { MessageCircle, Printer, Scissors, X } from "lucide-react";
import {
  formatISTDate,
  formatISTDateTime,
  formatMoneyINR,
  formatMonthLabel,
} from "@/lib/fee-math";
import type {
  PaymentRecord,
  ReceiptFormat,
  StatementRow,
} from "@/lib/fee-types";
import type { InstituteProfile, StudentRecord } from "@/lib/student-types";
import type { FeatureEligibility } from "@/lib/feature-config";

type ReceiptProps = {
  payment: PaymentRecord;
  features: FeatureEligibility;
  initialFormat?: ReceiptFormat;
  replacementReceiptNo?: string;
  onClose: () => void;
};

type ReceiptCopyProps = {
  payment: PaymentRecord;
  features: FeatureEligibility;
  format: Exclude<ReceiptFormat, "a4_dual">;
  copyLabel?: "Parent Copy" | "Institute Copy";
  compact?: boolean;
  replacementReceiptNo?: string;
};

function ReceiptSheetContent({
  payment,
  features,
  format,
  copyLabel,
  compact = false,
  replacementReceiptNo,
}: ReceiptCopyProps) {
  const s = payment.snapshot;
  const isCancelled = payment.status === "cancelled";

  return (
    <div className={`fm-copy-body ${compact ? "is-compact" : ""}`}>
      {isCancelled && (
        <div className="fm-watermark" aria-hidden="true">
          <span>CANCELLED</span>
        </div>
      )}

      {copyLabel && <div className="fm-copy-badge">{copyLabel}</div>}

      <header className="fm-rcp-head">
        <div className="fm-rcp-inst">
          {features.customReceiptBranding && (
            <Image
              src={s.instituteLogo}
              alt=""
              width={format === "thermal80" ? 26 : compact ? 30 : 38}
              height={format === "thermal80" ? 30 : compact ? 34 : 42}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <h1>{s.instituteName}</h1>
            <p>{s.instituteAddress}</p>
            <p>
              {s.institutePhone} · {s.instituteEmail}
            </p>
          </div>
        </div>
        <div className="fm-rcp-meta">
          <strong>{isCancelled ? "CANCELLED RECEIPT" : "FEE RECEIPT"}</strong>
          <div>No: {payment.receiptNo}</div>
          <div>{formatISTDateTime(payment.paidAtIso)}</div>
        </div>
      </header>

      <section className="fm-rcp-student">
        <div>
          <strong>Student:</strong> {s.studentName}
        </div>
        <div>
          <strong>Student ID:</strong> {s.studentCode}
        </div>
        <div>
          <strong>Guardian:</strong> {s.guardianName}
        </div>
        <div>
          <strong>Class / Batch:</strong> {s.className} · {s.batchName}
        </div>
      </section>

      <table className="fm-rcp-table">
        <thead>
          <tr>
            <th>Particulars</th>
            <th>Period</th>
            <th className="is-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {payment.allocations.map((a) => (
            <tr key={a.chargeId}>
              <td>
                {a.description}
                {a.isFuture ? " (Upcoming / Advance)" : ""}
              </td>
              <td style={{ whiteSpace: "nowrap" }}>
                {formatMonthLabel(a.periodMonth)}
              </td>
              <td className="is-num">{formatMoneyINR(a.amountPaise)}</td>
            </tr>
          ))}
          {payment.creditAddedPaise > 0 && (
            <tr>
              <td>Unallocated student credit</td>
              <td>Credit</td>
              <td className="is-num">
                {formatMoneyINR(payment.creditAddedPaise)}
              </td>
            </tr>
          )}
          {payment.creditUsedPaise > 0 && (
            <tr>
              <td>Existing credit balance applied</td>
              <td>Adjustment</td>
              <td className="is-num">
                −{formatMoneyINR(payment.creditUsedPaise)}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="fm-rcp-totals">
        <div>
          <span>Original charges (selected)</span>
          <span>{formatMoneyINR(s.originalChargesPaise)}</span>
        </div>
        {s.previouslyPaidOnSelectedPaise > 0 && (
          <div>
            <span>Previously paid</span>
            <span>−{formatMoneyINR(s.previouslyPaidOnSelectedPaise)}</span>
          </div>
        )}
        {s.discountsPaise > 0 && (
          <div>
            <span>
              {payment.advanceDiscountPaise > 0
                ? "Discounts (incl. advance)"
                : "Discounts"}
            </span>
            <span>−{formatMoneyINR(s.discountsPaise)}</span>
          </div>
        )}
        {s.waiversPaise > 0 && (
          <div>
            <span>{s.waiverPublicLabel || "Approved fee waiver"}</span>
            <span>−{formatMoneyINR(s.waiversPaise)}</span>
          </div>
        )}
        {s.lateFeesPaise > 0 && (
          <div>
            <span>Late fee</span>
            <span>+{formatMoneyINR(s.lateFeesPaise)}</span>
          </div>
        )}
        <div>
          <span>Net payable before payment</span>
          <span>{formatMoneyINR(s.netPayableBeforePaise)}</span>
        </div>

        {isCancelled ? (
          <>
            <div className="is-grand">
              <span>Original payment amount</span>
              <span
                style={{ textDecoration: "line-through", color: "#64748b" }}
              >
                {formatMoneyINR(payment.totalReceivedPaise)}
              </span>
            </div>
            <div style={{ fontWeight: 700, color: "#b91c1c" }}>
              <span>Effective payment after reversal</span>
              <span>₹0</span>
            </div>
          </>
        ) : (
          <div className="is-grand">
            <span>Amount received</span>
            <span>{formatMoneyINR(payment.totalReceivedPaise)}</span>
          </div>
        )}

        <div>
          <span>
            {isCancelled
              ? "Historical balance at issue"
              : "Current outstanding after payment"}
          </span>
          <strong>
            {s.currentOutstandingAfterPaise > 0
              ? formatMoneyINR(s.currentOutstandingAfterPaise)
              : "₹0 (Clear)"}
          </strong>
        </div>
        {s.futureChargesAfterPaise > 0 && (
          <div>
            <span>Upcoming charges (not yet due)</span>
            <span>{formatMoneyINR(s.futureChargesAfterPaise)}</span>
          </div>
        )}
        {s.creditBalanceAfterPaise > 0 && (
          <div>
            <span>Available credit balance</span>
            <span style={{ color: "#047857" }}>
              {formatMoneyINR(s.creditBalanceAfterPaise)}
            </span>
          </div>
        )}
      </div>

      <div className="fm-rcp-details">
        <div>
          <strong>Payment mode:</strong>{" "}
          {payment.splits.length === 0
            ? "Student credit"
            : payment.splits
                .map(
                  (sp) =>
                    `${sp.method} ${formatMoneyINR(sp.amountPaise)}${sp.reference ? ` (Ref: ${sp.reference})` : ""}`,
                )
                .join(" + ")}
        </div>
        <div>
          <strong>Collected by:</strong> {payment.collectedBy}
        </div>
        {isCancelled && (
          <div className="fm-rcp-cancel-box">
            <div>
              <strong>Cancelled on:</strong>{" "}
              {payment.reversedAt
                ? formatISTDateTime(payment.reversedAt)
                : formatISTDate(payment.paidOn)}
              {payment.reversedBy ? ` by ${payment.reversedBy}` : ""}
            </div>
            <div>
              <strong>Reason:</strong>{" "}
              {payment.reversalReason || "Reversed by Admin"}
            </div>
            {replacementReceiptNo && (
              <div>
                <strong>Replacement receipt:</strong> {replacementReceiptNo}
              </div>
            )}
          </div>
        )}
      </div>

      {format !== "thermal80" && (
        <div className={`fm-rcp-sign ${compact ? "is-compact" : ""}`}>
          <div className="fm-sign-box">Parent / Guardian</div>
          <div className="fm-sign-box">Authorized signatory</div>
        </div>
      )}

      <footer className="fm-rcp-foot">
        <span>Simulated prototype receipt — not a tax invoice.</span>
        <span className="fm-powered">
          <Image src="/brand/symbol.svg" alt="" width={16} height={12} />
          Powered by MyFeeDesk
        </span>
      </footer>
    </div>
  );
}

export function ReceiptPrintPreview({
  payment,
  features,
  initialFormat = "a5",
  replacementReceiptNo,
  onClose,
}: ReceiptProps) {
  const [format, setFormat] = useState<ReceiptFormat>(initialFormat);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  const s = payment.snapshot;
  const isCancelled = payment.status === "cancelled";
  const shareText = [
    `${s.instituteName} — Fee Receipt ${payment.receiptNo}`,
    `Student: ${s.studentName} (${s.studentCode})`,
    `Class/Batch: ${s.className} · ${s.batchName}`,
    isCancelled
      ? `Original amount: ${formatMoneyINR(payment.totalReceivedPaise)} | Effective: ₹0 (CANCELLED)`
      : `Amount received: ${formatMoneyINR(payment.totalReceivedPaise)}`,
    `Method: ${payment.splits.length === 0 ? "Student credit" : payment.splits.map((x) => `${x.method} ${formatMoneyINR(x.amountPaise)}`).join(" + ")}`,
    `Current outstanding: ${formatMoneyINR(s.currentOutstandingAfterPaise)}`,
    s.futureChargesAfterPaise > 0
      ? `Upcoming charges: ${formatMoneyINR(s.futureChargesAfterPaise)}`
      : "",
    s.creditBalanceAfterPaise > 0
      ? `Credit balance: ${formatMoneyINR(s.creditBalanceAfterPaise)}`
      : "",
    isCancelled ? `Reason: ${payment.reversalReason ?? "Reversed"}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const sheetCls =
    format === "thermal80"
      ? "fm-sheet fm-sheet--thermal80"
      : format === "a5"
        ? "fm-sheet fm-sheet--a5"
        : format === "a4_dual"
          ? "fm-sheet fm-sheet--a4 fm-sheet--dual"
          : "fm-sheet fm-sheet--a4";

  return createPortal(
    <div
      className="fm-print-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Receipt ${payment.receiptNo}`}
    >
      <div className="fm-print-bar">
        <div className="fm-print-bar-left">
          <strong>{payment.receiptNo}</strong>
          {features.a5Receipt && (
            <button
              type="button"
              className={`fm-fmt-btn ${format === "a5" ? "is-active" : ""}`}
              onClick={() => setFormat("a5")}
            >
              A5
            </button>
          )}
          <button
            type="button"
            className={`fm-fmt-btn ${format === "a4" ? "is-active" : ""}`}
            onClick={() => setFormat("a4")}
          >
            A4
          </button>
          <button
            type="button"
            className={`fm-fmt-btn ${format === "a4_dual" ? "is-active" : ""}`}
            onClick={() => setFormat("a4_dual")}
          >
            A4 Dual copy
          </button>
          {features.thermalReceipt80mm && (
            <button
              type="button"
              className={`fm-fmt-btn ${format === "thermal80" ? "is-active" : ""}`}
              onClick={() => setFormat("thermal80")}
            >
              80mm thermal
            </button>
          )}
        </div>
        <div className="fm-print-bar-right">
          {features.whatsappReminderPreview && (
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="sm-btn sm-btn--whatsapp sm-btn--sm"
            >
              <MessageCircle size={15} /> Share
            </a>
          )}
          <button
            type="button"
            className="sm-btn sm-btn--primary sm-btn--sm"
            onClick={() => window.print()}
          >
            <Printer size={15} /> Print / PDF
          </button>
          <button
            type="button"
            className="sm-icon-btn"
            style={{ color: "#fff" }}
            aria-label="Close receipt preview"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </div>

      <div className="fm-print-scroll">
        <article className={sheetCls}>
          {format === "a4_dual" ? (
            <div className="fm-dual-stack">
              <ReceiptSheetContent
                payment={payment}
                features={features}
                format="a4"
                copyLabel="Parent Copy"
                compact
                replacementReceiptNo={replacementReceiptNo}
              />
              <div className="fm-cut-line" aria-hidden="true">
                <Scissors size={13} />
                <span>Cut along dotted line</span>
              </div>
              <ReceiptSheetContent
                payment={payment}
                features={features}
                format="a4"
                copyLabel="Institute Copy"
                compact
                replacementReceiptNo={replacementReceiptNo}
              />
            </div>
          ) : (
            <ReceiptSheetContent
              payment={payment}
              features={features}
              format={format}
              replacementReceiptNo={replacementReceiptNo}
            />
          )}
        </article>
      </div>
    </div>,
    document.body,
  );
}

type StatementPrintProps = {
  institute: InstituteProfile;
  student: StudentRecord;
  classLabel: string;
  batchLabel: string;
  fromDate: string;
  toDate: string;
  rows: StatementRow[];
  openingPaise: number;
  closingPaise: number;
  currentPayableNowPaise: number;
  upcomingChargesPaise: number;
  creditBalancePaise: number;
  onClose: () => void;
};

export function StatementPrintPreview({
  institute,
  student,
  classLabel,
  batchLabel,
  fromDate,
  toDate,
  rows,
  openingPaise,
  closingPaise,
  currentPayableNowPaise,
  upcomingChargesPaise,
  creditBalancePaise,
  onClose,
}: StatementPrintProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fm-print-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Fee statement for ${student.name}`}
    >
      <div className="fm-print-bar">
        <div className="fm-print-bar-left">
          <strong>Fee Statement — {student.student_id}</strong>
          <span style={{ fontSize: "12px", color: "#cbd5e1" }}>
            {formatISTDate(fromDate)} to {formatISTDate(toDate)}
          </span>
        </div>
        <div className="fm-print-bar-right">
          <button
            type="button"
            className="sm-btn sm-btn--primary sm-btn--sm"
            onClick={() => window.print()}
          >
            <Printer size={15} /> Print / PDF
          </button>
          <button
            type="button"
            className="sm-icon-btn"
            style={{ color: "#fff" }}
            aria-label="Close statement preview"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </div>
      <div className="fm-print-scroll">
        <article className="fm-sheet fm-sheet--a4">
          <header className="fm-rcp-head">
            <div className="fm-rcp-inst">
              <Image src={institute.logo} alt="" width={40} height={44} />
              <div>
                <h1>{institute.name}</h1>
                <p>{institute.address}</p>
                <p>
                  {institute.phone} · {institute.email}
                </p>
              </div>
            </div>
            <div className="fm-rcp-meta">
              <strong>STUDENT FEE STATEMENT</strong>
              <div>
                {formatISTDate(fromDate)} to {formatISTDate(toDate)}
              </div>
            </div>
          </header>

          <section className="fm-rcp-student">
            <div className="fm-wrap-anywhere">
              <strong>Student:</strong> {student.name}
            </div>
            <div>
              <strong>Student ID:</strong> {student.student_id}
            </div>
            <div className="fm-wrap-anywhere">
              <strong>Guardian:</strong> {student.guardian_name}
            </div>
            <div>
              <strong>Class / Batch:</strong> {classLabel} · {batchLabel}
            </div>
            <div>
              <strong>Opening balance:</strong> {formatMoneyINR(openingPaise)}
            </div>
            <div>
              <strong>Ledger closing balance:</strong>{" "}
              {formatMoneyINR(closingPaise)}
            </div>
            <div>
              <strong>Currently payable:</strong>{" "}
              {formatMoneyINR(currentPayableNowPaise)}
            </div>
            <div>
              <strong>Upcoming charges:</strong>{" "}
              {formatMoneyINR(upcomingChargesPaise)}
            </div>
            {creditBalancePaise > 0 && (
              <div>
                <strong>Available credit:</strong>{" "}
                {formatMoneyINR(creditBalancePaise)}
              </div>
            )}
          </section>

          <table className="fm-rcp-table fm-stmt-print-table">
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
              {rows.map((r) => (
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
                  <td style={{ whiteSpace: "nowrap" }}>{r.ref ?? "—"}</td>
                  <td className="is-num">
                    {r.debitPaise ? formatMoneyINR(r.debitPaise) : "—"}
                  </td>
                  <td className="is-num">
                    {r.creditPaise ? formatMoneyINR(r.creditPaise) : "—"}
                  </td>
                  <td className="is-num">
                    {formatMoneyINR(r.runningBalancePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <p style={{ fontSize: "11px", color: "#64748b" }}>
            Ledger closing balance includes upcoming charges (if dated in range)
            less available credit. Internal administrative notes on waivers are
            redacted on parent-facing statements.
          </p>

          <footer className="fm-rcp-foot">
            <span>Simulated prototype statement — fictional data only.</span>
            <span className="fm-powered">
              <Image src="/brand/symbol.svg" alt="" width={16} height={12} />
              Powered by MyFeeDesk
            </span>
          </footer>
        </article>
      </div>
    </div>,
    document.body,
  );
}
