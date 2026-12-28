"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Copy,
  MessageCircle,
  Search,
  Wallet,
  X,
} from "lucide-react";
import {
  deriveStudentAccount,
  formatMoneyINR,
  formatMonthLabel,
} from "@/lib/fee-math";
import { PROTOTYPE_INSTITUTE } from "@/lib/student-prototype";
import {
  effectiveWhatsAppNumber,
  formatIndianMobile,
  todayInKolkata,
  type StudentRecord,
} from "@/lib/student-types";
import { usePrototypeStore } from "@/components/prototype/prototype-store";
import { StudentShell } from "@/components/students/student-shell";
import "@/components/students/students.css";
import "./fees.css";

type DueTab = "overdue" | "current" | "all";
type SortKey = "amount_desc" | "age_desc" | "name_asc";

export function PendingFeesWorkspace() {
  const store = usePrototypeStore();
  const today = todayInKolkata();
  const [tab, setTab] = useState<DueTab>("overdue");
  const [classFilter, setClassFilter] = useState("");
  const [batchFilter, setBatchFilter] = useState("");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("amount_desc");
  const [reminderStudent, setReminderStudent] = useState<{
    student: StudentRecord;
    overdue: number;
    current: number;
    credit: number;
    months: string[];
  } | null>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const list = store.students
      .filter((s) => s.active)
      .map((s) => {
        const acct = deriveStudentAccount(
          s.id,
          store.charges,
          store.payments,
          store.refunds,
          today,
          store.lateFeePolicy,
        );
        const batch = store.batchMap.get(s.batch_id);
        const unpaidMonths = acct.charges
          .filter((c) => !c.isFuture && c.balancePaise > 0)
          .map((c) => formatMonthLabel(c.periodMonth));
        return {
          student: s,
          batch,
          overdue: acct.overdueAmountPaise,
          current: acct.currentFeesPaise,
          totalDue: acct.overdueAmountPaise + acct.currentFeesPaise,
          lateFees: acct.totalLateFeesPaise,
          credit: acct.creditBalancePaise,
          oldestDays: acct.oldestDueDays,
          unpaidMonths: [...new Set(unpaidMonths)],
        };
      })
      .filter((r) => {
        if (r.totalDue <= 0) return false;
        if (tab === "overdue" && r.overdue <= 0) return false;
        if (tab === "current" && r.current <= 0) return false;
        if (classFilter && r.batch?.className !== classFilter) return false;
        if (batchFilter && r.student.batch_id !== batchFilter) return false;
        if (!q) return true;
        return (
          r.student.name.toLowerCase().includes(q) ||
          r.student.student_id.toLowerCase().includes(q) ||
          r.student.guardian_name.toLowerCase().includes(q) ||
          (digits.length >= 2 && r.student.mobile.includes(digits))
        );
      });

    list.sort((a, b) => {
      if (sortBy === "age_desc")
        return b.oldestDays - a.oldestDays || b.totalDue - a.totalDue;
      if (sortBy === "name_asc")
        return a.student.name.localeCompare(b.student.name);
      return b.totalDue - a.totalDue;
    });
    return list;
  }, [
    store.students,
    store.charges,
    store.payments,
    store.refunds,
    store.batchMap,
    store.lateFeePolicy,
    today,
    tab,
    classFilter,
    batchFilter,
    query,
    sortBy,
  ]);

  const totalShown = rows.reduce(
    (s, r) =>
      s +
      (tab === "current"
        ? r.current
        : tab === "overdue"
          ? r.overdue
          : r.totalDue),
    0,
  );
  const classes = useMemo(
    () => [...new Set(store.batchOptions.map((b) => b.className))],
    [store.batchOptions],
  );

  const reminderMessage = reminderStudent
    ? [
        `Namaste ${reminderStudent.student.guardian_name},`,
        `This is a polite fee reminder from ${PROTOTYPE_INSTITUTE.name} for ${reminderStudent.student.name} (${reminderStudent.student.student_id}).`,
        `Pending periods: ${reminderStudent.months.join(", ")}.`,
        reminderStudent.overdue > 0
          ? `Overdue: ${formatMoneyINR(reminderStudent.overdue)}`
          : "",
        reminderStudent.current > 0
          ? `Current month due: ${formatMoneyINR(reminderStudent.current)}`
          : "",
        reminderStudent.credit > 0
          ? `Available credit: ${formatMoneyINR(reminderStudent.credit)}.`
          : "",
        `Payable after credit: ${formatMoneyINR(Math.max(0, reminderStudent.overdue + reminderStudent.current - reminderStudent.credit))}.`,
        `Please share the payment confirmation at the desk if already paid. Thank you!`,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const reminderPhone = reminderStudent
    ? effectiveWhatsAppNumber(reminderStudent.student)
    : null;

  return (
    <StudentShell
      activeSection="pending"
      institute={PROTOTYPE_INSTITUTE}
      role={store.role}
      onRoleChange={store.setRole}
    >
      <div className="fm-page-pad">
        <div className="sm-page-head">
          <div className="sm-page-title-block">
            <h1>Pending Fees</h1>
            <p className="fm-subtitle">
              Track overdue and current dues separately, with one-tap collection
              and manual WhatsApp reminder previews (no auto-sending).
            </p>
          </div>
          <div
            className="fm-pill fm-pill--danger"
            style={{ fontSize: "13px", padding: "6px 12px" }}
          >
            {rows.length} student{rows.length === 1 ? "" : "s"} ·{" "}
            {tab === "overdue"
              ? "Overdue"
              : tab === "current"
                ? "Current"
                : "Outstanding"}{" "}
            {formatMoneyINR(totalShown)}
          </div>
        </div>

        <section className="panel fm-card">
          <div className="fm-toolbar">
            <div
              className="sm-pill-tabs"
              role="tablist"
              aria-label="Due filter"
            >
              {(
                [
                  ["overdue", "Overdue"],
                  ["current", "Current"],
                  ["all", "All"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="fm-pending-filters">
              <div className="sm-search-box fm-pending-search">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search pending students"
                  placeholder="Search student or ID"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              <select
                aria-label="Filter by class"
                value={classFilter}
                onChange={(e) => {
                  setClassFilter(e.target.value);
                  setBatchFilter("");
                }}
              >
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by batch"
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
              >
                <option value="">All batches</option>
                {store.batchOptions
                  .filter((b) => !classFilter || b.className === classFilter)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
              </select>

              <select
                aria-label="Sort pending list"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
              >
                <option value="amount_desc">Highest due</option>
                <option value="age_desc">Oldest due</option>
                <option value="name_asc">Name A–Z</option>
              </select>
            </div>
          </div>

          {!rows.length ? (
            <div className="sm-empty">
              <CheckCircle2 size={28} />
              <h3>No students in this due view</h3>
              <p>Try switching tabs or clearing your filters.</p>
            </div>
          ) : (
            <>
              <div className="fm-desktop-only fm-table-wrap">
                <table className="fm-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Class / Batch</th>
                      <th>Age</th>
                      <th className="is-num">Overdue</th>
                      <th className="is-num">Current</th>
                      <th className="is-num">Total Due</th>
                      <th className="is-num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.student.id}>
                        <td>
                          <strong>{r.student.name}</strong>
                          <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                            {r.student.student_id} · {r.student.guardian_name} ·{" "}
                            {formatIndianMobile(r.student.mobile)}
                          </div>
                        </td>
                        <td>
                          {r.batch?.className}
                          <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                            {r.batch?.label}
                          </div>
                        </td>
                        <td>
                          {r.oldestDays > 0 ? (
                            <span
                              className={`fm-pill ${r.oldestDays >= 30 ? "fm-pill--danger" : "fm-pill--warn"}`}
                            >
                              {r.oldestDays}d late
                            </span>
                          ) : (
                            <span className="fm-pill fm-pill--info">
                              Current
                            </span>
                          )}
                        </td>
                        <td
                          className="is-num"
                          style={{
                            color: r.overdue > 0 ? "#b91c1c" : "#64748b",
                          }}
                        >
                          {formatMoneyINR(r.overdue)}
                        </td>
                        <td className="is-num">{formatMoneyINR(r.current)}</td>
                        <td className="is-num">
                          <strong>{formatMoneyINR(r.totalDue)}</strong>
                        </td>
                        <td className="is-num">
                          <div style={{ display: "inline-flex", gap: "6px" }}>
                            {store.features.whatsappReminderPreview && (
                              <button
                                type="button"
                                className="sm-btn sm-btn--whatsapp sm-btn--sm"
                                onClick={() =>
                                  setReminderStudent({
                                    student: r.student,
                                    overdue: r.overdue,
                                    current: r.current,
                                    credit: r.credit,
                                    months: r.unpaidMonths,
                                  })
                                }
                              >
                                <MessageCircle size={14} /> Remind
                              </button>
                            )}
                            <Link
                              href={`/prototype/collect/?student=${r.student.id}`}
                              className="sm-btn sm-btn--primary sm-btn--sm"
                            >
                              <Wallet size={14} /> Collect
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="fm-mobile-cards">
                {rows.map((r) => (
                  <article key={r.student.id} className="fm-mobile-card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "8px",
                      }}
                    >
                      <div>
                        <strong>{r.student.name}</strong>
                        <div style={{ fontSize: "12px", color: "#64748b" }}>
                          {r.student.student_id} · {r.batch?.label}
                        </div>
                      </div>
                      <strong
                        style={{ color: r.overdue > 0 ? "#b91c1c" : "#0f172a" }}
                      >
                        {formatMoneyINR(r.totalDue)}
                      </strong>
                    </div>
                    <div className="fm-charge-meta">
                      {r.oldestDays > 0 && (
                        <span
                          className={`fm-pill ${r.oldestDays >= 30 ? "fm-pill--danger" : "fm-pill--warn"}`}
                        >
                          {r.oldestDays}d late
                        </span>
                      )}
                      <span>Overdue: {formatMoneyINR(r.overdue)}</span>
                      <span>Current: {formatMoneyINR(r.current)}</span>
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "8px",
                      }}
                    >
                      {store.features.whatsappReminderPreview && (
                        <button
                          type="button"
                          className="sm-btn sm-btn--whatsapp sm-btn--sm"
                          onClick={() =>
                            setReminderStudent({
                              student: r.student,
                              overdue: r.overdue,
                              current: r.current,
                              credit: r.credit,
                              months: r.unpaidMonths,
                            })
                          }
                        >
                          <MessageCircle size={14} /> Remind
                        </button>
                      )}
                      <Link
                        href={`/prototype/collect/?student=${r.student.id}`}
                        className="sm-btn sm-btn--primary sm-btn--sm"
                      >
                        <Wallet size={14} /> Collect
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>

        {reminderStudent && (
          <div
            className="sm-overlay sm-overlay--center"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setReminderStudent(null);
            }}
          >
            <div
              className="sm-confirm-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="wa-title"
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <h3 id="wa-title">WhatsApp reminder preview</h3>
                <button
                  type="button"
                  className="sm-icon-btn"
                  aria-label="Close reminder"
                  onClick={() => setReminderStudent(null)}
                >
                  <X size={18} />
                </button>
              </div>
              <p className="fm-card-sub" style={{ marginBottom: "10px" }}>
                Manual preview only — MyFeeDesk never sends messages
                automatically.
              </p>
              <div className="fm-wa-preview">{reminderMessage}</div>
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(reminderMessage);
                      store.showToast("Reminder text copied.");
                    } catch {
                      store.showToast("Copy unavailable in this browser.");
                    }
                  }}
                >
                  <Copy size={15} /> Copy text
                </button>
                {reminderPhone && (
                  <a
                    href={`https://wa.me/91${reminderPhone}?text=${encodeURIComponent(reminderMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sm-btn sm-btn--whatsapp"
                  >
                    <MessageCircle size={15} /> Open WhatsApp
                  </a>
                )}
              </div>
            </div>
          </div>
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
