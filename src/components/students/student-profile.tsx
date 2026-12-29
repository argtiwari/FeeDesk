"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  CalendarDays,
  Check,
  Copy,
  FileText,
  GraduationCap,
  History,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Printer,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  User,
  UserX,
  Users,
  X,
} from "lucide-react";
import {
  DEACTIVATION_REASONS,
  effectiveWhatsAppNumber,
  formatDateIN,
  formatIndianMobile,
  todayInKolkata,
  type BatchOption,
  type StudentRecord,
  type UserRole,
} from "@/lib/student-types";
import { StudentAvatar } from "./student-avatar";

type Props = {
  student: StudentRecord;
  batch?: BatchOption;
  siblings: StudentRecord[];
  institutePrefix: string;
  role: UserRole;
  activeCount: number;
  planLimit: number;
  reactivationBlockReason?: string;
  initialSection?: "overview" | "history";
  suspended?: boolean;
  onEdit: (s: StudentRecord) => void;
  onDeactivate: (s: StudentRecord, date: string, reason: string) => void;
  onReactivate: (s: StudentRecord) => void;
  onTransfer?: (s: StudentRecord) => void;
  live?: { readOnly: boolean; onRestore: () => void };
  onPrint?: (s: StudentRecord) => void;
  onSelectStudent: (s: StudentRecord) => void;
  onClose: () => void;
};

export function StudentProfile({
  student,
  batch,
  siblings,
  institutePrefix,
  role,
  activeCount,
  planLimit,
  reactivationBlockReason,
  initialSection = "overview",
  suspended = false,
  onEdit,
  onDeactivate,
  onReactivate,
  onTransfer,
  live,
  onPrint,
  onSelectStudent,
  onClose,
}: Props) {
  const [confirmMode, setConfirmMode] = useState<
    "deactivate" | "reactivate" | null
  >(null);
  const [deactReason, setDeactReason] = useState<string>(
    DEACTIVATION_REASONS[0],
  );
  const [deactDate, setDeactDate] = useState<string>(todayInKolkata());
  const [customNote, setCustomNote] = useState("");
  const [copied, setCopied] = useState(false);
  const historyRef = useRef<HTMLElement>(null);

  const canManage = role === "admin" && !live?.readOnly;
  const restricted = Boolean(live && role === "accountant");
  const canReactivate =
    !student.active && activeCount < planLimit && !reactivationBlockReason;
  const waNumber = restricted ? null : effectiveWhatsAppNumber(student);

  useEffect(() => {
    if (initialSection === "history") {
      setTimeout(() => {
        historyRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 120);
    }
  }, [initialSection, student.id]);

  useEffect(() => {
    if (suspended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirmMode) setConfirmMode(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmMode, onClose, suspended]);

  async function copyStudentId() {
    try {
      await navigator.clipboard.writeText(student.student_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard may be unavailable on non-HTTPS origins. */
    }
  }

  return (
    <div
      className="sm-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sm-drawer sm-drawer--profile"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-title"
      >
        <div className="sm-drawer-head">
          <button
            type="button"
            className="sm-icon-btn sm-mobile-back"
            aria-label="Back to students"
            onClick={onClose}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="sm-drawer-title-wrap">
            <h2 id="profile-title">Student profile</h2>
          </div>
          <button
            type="button"
            className="sm-icon-btn sm-desktop-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="sm-drawer-body">
          {/* Hero identity card */}
          <div className="sm-profile-hero">
            <StudentAvatar
              name={student.name}
              seed={student.student_id}
              size="xl"
            />
            <div className="sm-profile-hero-info">
              <div className="sm-profile-badges">
                <span
                  className={
                    "sm-status-pill " +
                    (student.active
                      ? "sm-status-pill--active"
                      : "sm-status-pill--inactive")
                  }
                >
                  {student.active ? "Active" : "Inactive"}
                </span>
                <button
                  type="button"
                  className="sm-code-chip sm-code-chip--btn"
                  title="Copy permanent Student ID"
                  aria-label={
                    copied
                      ? "Student ID copied"
                      : `Copy Student ID ${student.student_id}`
                  }
                  onClick={copyStudentId}
                >
                  {institutePrefix && (
                    <span className="sm-code-prefix">{institutePrefix}</span>
                  )}
                  <span>{student.student_id}</span>
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
              <h3>{student.name}</h3>
              <p>
                {batch?.label ?? "Unassigned"} · Admitted{" "}
                {formatDateIN(student.admitted_on)}
              </p>
            </div>
          </div>
          {/* Primary action strip */}
          <div className="sm-profile-actions">
            {canManage && (
              <button
                type="button"
                className="sm-btn sm-btn--primary"
                onClick={() => onEdit(student)}
              >
                <Pencil size={16} /> Edit details
              </button>
            )}
            {onPrint && (
              <>
                {" "}
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => onPrint(student)}
                >
                  <Printer size={16} /> Admission form
                </button>
              </>
            )}{" "}
            {canManage && student.active && onTransfer && (
              <button
                type="button"
                className="sm-btn sm-btn--secondary"
                onClick={() => onTransfer(student)}
              >
                <ArrowLeftRight size={16} /> Transfer
              </button>
            )}
            {canManage && (
              <button
                type="button"
                className={
                  "sm-btn " +
                  (student.active
                    ? "sm-btn--ghost-danger"
                    : "sm-btn--secondary")
                }
                disabled={!student.active && !canReactivate}
                title={
                  !student.active && !canReactivate
                    ? reactivationBlockReason ||
                      `Plan limit reached (${activeCount}/${planLimit})`
                    : undefined
                }
                onClick={() =>
                  live && !student.active
                    ? live.onRestore()
                    : setConfirmMode(
                        student.active ? "deactivate" : "reactivate",
                      )
                }
              >
                {student.active ? (
                  <>
                    <UserX size={16} /> Deactivate
                  </>
                ) : (
                  <>
                    <RotateCcw size={16} /> Reactivate
                  </>
                )}
              </button>
            )}
          </div>
          {/* Quick guardian contact buttons (manual only, never auto-send) */}
          <div className="sm-contact-strip">
            <a
              href={`tel:+91${student.mobile}`}
              className="sm-btn sm-btn--secondary sm-btn--sm"
            >
              <Phone size={15} /> Call guardian
            </a>
            {waNumber && (
              <a
                href={`https://wa.me/91${waNumber}`}
                target="_blank"
                rel="noopener noreferrer"
                className="sm-btn sm-btn--whatsapp sm-btn--sm"
              >
                <MessageCircle size={15} /> WhatsApp
              </a>
            )}
          </div>
          {role === "accountant" && (
            <div className="sm-banner sm-banner--info">
              <ShieldCheck size={17} />
              <div>
                <strong>Accountant access (read-only profile)</strong>
                <p>
                  Only an Institute Admin can edit details or change enrollment
                  status.
                </p>
              </div>
            </div>
          )}
          {!student.active && (
            <div className="sm-banner sm-banner--neutral">
              <CalendarDays size={17} />
              <div>
                <strong>
                  {student.deactivated_on
                    ? "Inactive since " + formatDateIN(student.deactivated_on)
                    : "Inactive"}
                </strong>
                <p>
                  {!restricted && (
                    <>
                      Reason: {student.deactivation_reason || "Not specified"}
                      .{" "}
                    </>
                  )}
                  Record history is preserved and excluded from active capacity
                  ({activeCount} / {planLimit}).
                </p>
              </div>
            </div>
          )}
          {/* Identifiers & Class */}
          <section className="sm-profile-card">
            <h4>
              <GraduationCap size={16} /> Identifiers &amp; enrollment
            </h4>
            <dl className="sm-dl-grid">
              <div>
                <dt>Permanent Student ID</dt>
                <dd className="sm-mono">{student.student_id}</dd>
              </div>
              {!restricted && (
                <>
                  {" "}
                  <div>
                    <dt>Admission number</dt>
                    <dd>{student.admission_number || "Not assigned"}</dd>
                  </div>
                  <div>
                    <dt>Roll number</dt>
                    <dd>{student.roll_number || "Not assigned"}</dd>
                  </div>
                </>
              )}{" "}
              <div>
                <dt>Academic session</dt>
                <dd>{batch?.sessionName ?? "—"}</dd>
              </div>
              <div>
                <dt>Class</dt>
                <dd>{batch?.className ?? "—"}</dd>
              </div>
              <div>
                <dt>Batch</dt>
                <dd>{(live ? batch?.name : batch?.label) ?? "—"}</dd>
              </div>
            </dl>
          </section>
          {!restricted && (
            <>
              {" "}
              {/* Personal details */}
              <section className="sm-profile-card">
                <h4>
                  <User size={16} /> Personal information
                </h4>
                <dl className="sm-dl-grid">
                  <div>
                    <dt>Date of birth</dt>
                    <dd>
                      {student.date_of_birth
                        ? formatDateIN(student.date_of_birth)
                        : "Not provided"}
                    </dd>
                  </div>
                  <div>
                    <dt>Gender</dt>
                    <dd>{student.gender || "Not provided"}</dd>
                  </div>
                  <div className="sm-dl-wide">
                    <dt>Previous school / institute</dt>
                    <dd>{student.previous_school || "Not provided"}</dd>
                  </div>
                </dl>
                {student.remarks && (
                  <div className="sm-remarks-box">
                    <span>
                      <FileText size={13} aria-hidden="true" /> Remarks
                    </span>
                    <p>{student.remarks}</p>
                  </div>
                )}
              </section>
            </>
          )}{" "}
          {/* Guardian details */}
          <section className="sm-profile-card">
            <h4>
              <Phone size={16} /> Guardian &amp; contact
            </h4>
            <dl className="sm-dl-grid">
              <div>
                <dt>Guardian name</dt>
                <dd>
                  {student.guardian_name}
                  {student.guardian_relation
                    ? ` (${student.guardian_relation})`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Primary mobile</dt>
                <dd className="sm-mono">
                  <a href={`tel:+91${student.mobile}`} className="sm-tel-link">
                    +91 {formatIndianMobile(student.mobile)}
                  </a>
                </dd>
              </div>
              {!restricted && (
                <>
                  {" "}
                  <div>
                    <dt>Father’s name</dt>
                    <dd>{student.father_name || "Not provided"}</dd>
                  </div>
                  <div>
                    <dt>Mother’s name</dt>
                    <dd>{student.mother_name || "Not provided"}</dd>
                  </div>
                  <div>
                    <dt>Alternate mobile</dt>
                    <dd className="sm-mono">
                      {student.alternate_mobile
                        ? `+91 ${formatIndianMobile(student.alternate_mobile)}`
                        : "Not provided"}
                    </dd>
                  </div>
                  <div>
                    <dt>WhatsApp</dt>
                    <dd className="sm-mono">
                      {waNumber
                        ? `+91 ${formatIndianMobile(waNumber)}${student.whatsapp_same !== false ? " (Same)" : ""}`
                        : "Not provided"}
                    </dd>
                  </div>
                  <div className="sm-dl-wide">
                    <dt>
                      <MapPin size={13} aria-hidden="true" /> Address
                    </dt>
                    <dd>{student.address || "Not provided"}</dd>
                  </div>
                </>
              )}{" "}
            </dl>

            {siblings.length > 0 && (
              <div className="sm-sibling-list">
                <span>
                  <Users size={14} aria-hidden="true" /> Other students using
                  this mobile
                </span>
                <div>
                  {siblings.map((sib) => (
                    <button
                      key={sib.id}
                      type="button"
                      className="sm-sibling-chip"
                      onClick={() => onSelectStudent(sib)}
                    >
                      <StudentAvatar
                        name={sib.name}
                        seed={sib.student_id}
                        size="sm"
                      />
                      <span>
                        <strong>{sib.name}</strong>
                        <small>{sib.student_id}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
          {!restricted && (
            <>
              {/* Enrollment history */}
              <section ref={historyRef} className="sm-profile-card">
                <h4>
                  <History size={16} /> Enrollment history
                </h4>
                {live && !student.history?.length && (
                  <p>No enrollment events available.</p>
                )}
                {live && student.history?.length === 50 && (
                  <p>Latest 50 events</p>
                )}
                <ol className="sm-history-list">
                  {(student.history ?? []).map((evt) => (
                    <li key={evt.id}>
                      <span
                        className={`sm-history-dot sm-history-dot--${evt.action.toLowerCase()}`}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="sm-history-top">
                          <strong>{evt.action}</strong>
                          <span>
                            {evt.date ? formatDateIN(evt.date) : "Date unknown"}
                          </span>
                        </div>
                        <p>{evt.note}</p>
                        {!live && <small>By {evt.actor} (simulated)</small>}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            </>
          )}
          {/* Reserved future fee extensibility — NO fake numbers */}
          <section className="sm-profile-card sm-profile-card--reserved">
            <div className="sm-reserved-head">
              <h4>
                <ReceiptText size={16} /> Fee history &amp; receipts
              </h4>
              <span className="sm-soon-pill">Planned</span>
            </div>
            <p className="sm-reserved-copy">
              Monthly invoices, payment history, PDF receipts and outstanding
              balances will appear here once billing is connected.
            </p>
            <div className="sm-reserved-slots" aria-hidden="true">
              <div>
                <span>Balance</span>
                <strong>Not connected</strong>
              </div>
              <div>
                <span>Invoices</span>
                <strong>—</strong>
              </div>
              <div>
                <span>Receipts</span>
                <strong>—</strong>
              </div>
            </div>
          </section>
        </div>

        {/* Deactivate / Reactivate Confirmation Dialog */}
        {confirmMode && (
          <div className="sm-confirm-backdrop" role="presentation">
            <div
              className="sm-confirm-card"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="toggle-status-title"
            >
              <h3 id="toggle-status-title">
                {confirmMode === "deactivate"
                  ? `Deactivate ${student.name}?`
                  : `Reactivate ${student.name}?`}
              </h3>
              {confirmMode === "deactivate" ? (
                <>
                  <p>
                    Their record ({student.student_id}) is preserved for
                    history. Active usage drops from {activeCount} to{" "}
                    {activeCount - 1} of {planLimit}.
                  </p>
                  <div className="sm-field sm-confirm-field">
                    <label htmlFor="deact-reason">Reason</label>
                    <select
                      id="deact-reason"
                      value={deactReason}
                      onChange={(e) => setDeactReason(e.target.value)}
                    >
                      {DEACTIVATION_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  {deactReason === "Other" && (
                    <div className="sm-field sm-confirm-field">
                      <label htmlFor="deact-note">Note (optional)</label>
                      <input
                        id="deact-note"
                        type="text"
                        maxLength={120}
                        placeholder="Brief reason"
                        value={customNote}
                        onChange={(e) => setCustomNote(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="sm-field sm-confirm-field">
                    <label htmlFor="deact-date">Effective date</label>
                    <input
                      id="deact-date"
                      min={live ? student.admitted_on : undefined}
                      type="date"
                      max={todayInKolkata()}
                      value={deactDate}
                      onChange={(e) => setDeactDate(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <p>
                  Their record ({student.student_id}) will return to Active.
                  Active usage will change from {activeCount} to{" "}
                  {activeCount + 1} of {planLimit}.
                </p>
              )}
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => setConfirmMode(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={
                    "sm-btn " +
                    (confirmMode === "deactivate"
                      ? "sm-btn--danger"
                      : "sm-btn--primary")
                  }
                  disabled={
                    !!live &&
                    confirmMode === "deactivate" &&
                    (!deactDate ||
                      deactDate < student.admitted_on ||
                      deactDate > todayInKolkata())
                  }
                  onClick={() => {
                    if (confirmMode === "deactivate") {
                      const finalReason =
                        deactReason === "Other" && customNote.trim()
                          ? customNote.trim()
                          : deactReason;
                      onDeactivate(student, deactDate, finalReason);
                    } else {
                      onReactivate(student);
                    }
                    setConfirmMode(null);
                  }}
                >
                  {confirmMode === "deactivate"
                    ? "Deactivate student"
                    : "Reactivate student"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
