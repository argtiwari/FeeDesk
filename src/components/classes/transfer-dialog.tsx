"use client";
import { useDialogFocus } from "./dialog-focus";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, AlertTriangle, X } from "lucide-react";
import {
  TRANSFER_REASONS,
  formatPaiseINR,
  getBatchFeeSource,
  getBatchOccupancy,
  getEffectiveBatchFee,
  validateTransfer,
  type AcademicSession,
  type BatchRecord,
  type ClassProgram,
} from "@/lib/classes-types";
import { todayInKolkata, type StudentRecord } from "@/lib/student-types";

type Props = {
  student: StudentRecord;
  classes: ClassProgram[];
  batches: BatchRecord[];
  sessions: AcademicSession[];
  students: StudentRecord[];
  onConfirm: (
    studentId: string,
    targetBatchId: string,
    effectiveDate: string,
    reason: string,
  ) => void;
  onClose: () => void;
};

function feeSummary(
  batch: BatchRecord | undefined,
  cls: ClassProgram | undefined,
) {
  if (!batch) return "—";
  const fee = getEffectiveBatchFee(batch, cls);
  if (fee === undefined) return "Not set";
  const source = getBatchFeeSource(batch, cls);
  return `${formatPaiseINR(fee)}/mo · ${source === "override" ? "Batch override" : "Class default"}`;
}

export function TransferDialog({
  student,
  classes,
  batches,
  sessions,
  students,
  onConfirm,
  onClose,
}: Props) {
  const sessionMap = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions],
  );
  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes],
  );

  const sourceBatch = batches.find((b) => b.id === student.batch_id);
  const sourceClass = sourceBatch
    ? classMap.get(sourceBatch.class_id)
    : undefined;
  const sourceSession = sourceBatch
    ? sessionMap.get(sourceBatch.session_id)
    : undefined;
  const sourceOcc = sourceBatch
    ? getBatchOccupancy(sourceBatch, students)
    : null;

  const eligibleClasses = useMemo(
    () =>
      classes.filter((c) => {
        if (c.status !== "active") return false;
        const sess = sessionMap.get(c.session_id);
        return sess?.status !== "archived";
      }),
    [classes, sessionMap],
  );

  const eligibleBatches = useMemo(
    () =>
      batches.filter((b) => {
        if (b.status !== "active" || b.id === student.batch_id) return false;
        const cls = classMap.get(b.class_id);
        const sess = sessionMap.get(b.session_id);
        return cls?.status === "active" && sess?.status !== "archived";
      }),
    [batches, student.batch_id, classMap, sessionMap],
  );

  // Require intentional destination selection — never pre-select a batch automatically.
  const dialogRef = useDialogFocus();
  const [targetId, setTargetId] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(todayInKolkata());
  const [reasonChoice, setReasonChoice] = useState<string>(TRANSFER_REASONS[0]);
  const [customNote, setCustomNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const targetBatch = batches.find((b) => b.id === targetId);
  const targetClass = targetBatch
    ? classMap.get(targetBatch.class_id)
    : undefined;
  const targetSession = targetBatch
    ? sessionMap.get(targetBatch.session_id)
    : undefined;
  const targetOcc = targetBatch
    ? getBatchOccupancy(targetBatch, students)
    : null;

  const currentFeeLabel = feeSummary(sourceBatch, sourceClass);
  const targetFeeLabel = feeSummary(targetBatch, targetClass);
  const showFeeCompare =
    Boolean(targetBatch) &&
    (getEffectiveBatchFee(sourceBatch!, sourceClass) !== undefined ||
      getEffectiveBatchFee(targetBatch!, targetClass) !== undefined);

  function submit() {
    const issue = validateTransfer(
      student,
      targetBatch,
      students,
      effectiveDate,
      todayInKolkata(),
      { targetClass, targetSession },
    );
    if (issue) {
      setError(issue);
      return;
    }
    const finalReason =
      reasonChoice === "Other" && customNote.trim()
        ? customNote.trim()
        : reasonChoice;
    onConfirm(student.id, targetId, effectiveDate, finalReason);
    onClose();
  }

  return (
    <div
      className="sm-overlay sm-overlay--center"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sm-confirm-card cb-transfer-card"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-title"
      >
        <div className="cb-modal-head">
          <div>
            <h3 id="transfer-title">Transfer student</h3>
            <p className="cb-modal-sub">
              {student.name} ·{" "}
              <span className="sm-mono">{student.student_id}</span>
            </p>
          </div>
          <button
            type="button"
            className="sm-icon-btn"
            aria-label="Close transfer dialog"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>

        <div className="cb-transfer-flow">
          <div className="cb-flow-box">
            <span>From (current)</span>
            <strong>{sourceBatch?.name ?? "—"}</strong>
            <small>
              {sourceClass?.name ?? "—"}
              {sourceSession ? ` · ${sourceSession.name}` : ""}
            </small>
            {sourceOcc && (
              <small className="cb-flow-meta">
                {sourceOcc.capacity !== undefined
                  ? `${sourceOcc.activeCount}${targetBatch ? ` → ${Math.max(0, sourceOcc.activeCount - 1)}` : ""} / ${sourceOcc.capacity}`
                  : `${sourceOcc.activeCount}${targetBatch ? ` → ${Math.max(0, sourceOcc.activeCount - 1)}` : ""} enrolled`}
              </small>
            )}
          </div>
          <ArrowRight size={18} className="cb-flow-arrow" aria-hidden="true" />
          <div className="cb-flow-box is-target">
            <span>To (destination)</span>
            <strong>{targetBatch?.name ?? "Choose batch"}</strong>
            <small>
              {targetClass
                ? `${targetClass.name}${targetSession ? ` · ${targetSession.name}` : ""}`
                : "Select below"}
            </small>
            {targetOcc && (
              <small className="cb-flow-meta">
                {targetOcc.capacity !== undefined
                  ? `${targetOcc.activeCount} → ${targetOcc.activeCount + 1} / ${targetOcc.capacity}`
                  : `${targetOcc.activeCount} → ${targetOcc.activeCount + 1} enrolled`}
              </small>
            )}
          </div>
        </div>

        {showFeeCompare && (
          <div className="cb-fee-compare" role="note">
            <div>
              <span>Current fee preview</span>
              <strong>{currentFeeLabel}</strong>
            </div>
            <div>
              <span>Destination fee preview</span>
              <strong>{targetFeeLabel}</strong>
            </div>
            <p>
              Preview only — transfers do not create invoices or alter past
              dues.
            </p>
          </div>
        )}

        <div className="sm-field-stack">
          <div className="sm-field">
            <label htmlFor="tr-target">Destination class &amp; batch</label>
            <select
              id="tr-target"
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setError("");
              }}
            >
              <option value="">Select destination batch…</option>
              {eligibleClasses.map((cls) => {
                const classBatches = eligibleBatches.filter(
                  (b) => b.class_id === cls.id,
                );
                if (!classBatches.length) return null;
                const sess = sessionMap.get(cls.session_id);
                const groupLabel = sess
                  ? `${cls.name} · ${sess.name}`
                  : cls.name;
                return (
                  <optgroup key={cls.id} label={groupLabel}>
                    {classBatches.map((b) => {
                      const occ = getBatchOccupancy(b, students);
                      const seats =
                        occ.capacity !== undefined
                          ? `${occ.activeCount}/${occ.capacity}${occ.isFull ? " · Full" : ""}`
                          : `${occ.activeCount} enrolled · No limit`;
                      return (
                        <option key={b.id} value={b.id} disabled={occ.isFull}>
                          {cls.name} → {b.name} ({seats})
                        </option>
                      );
                    })}
                  </optgroup>
                );
              })}
            </select>
            {targetOcc && (
              <p className="sm-field-hint">
                {targetOcc.capacity !== undefined
                  ? `Destination occupancy after transfer: ${targetOcc.activeCount + 1}/${targetOcc.capacity} seats used.`
                  : "Unlimited seat capacity in destination batch."}
              </p>
            )}
          </div>

          <div className="sm-field">
            <label htmlFor="tr-date">Effective date</label>
            <input
              id="tr-date"
              type="date"
              min={student.admitted_on}
              max={todayInKolkata()}
              value={effectiveDate}
              onChange={(e) => {
                setEffectiveDate(e.target.value);
                setError("");
              }}
            />
            <p className="sm-field-hint">
              Must be between the admission date and today. Future scheduling is
              not supported yet.
            </p>
          </div>

          <div className="sm-field">
            <label htmlFor="tr-reason">Reason (optional)</label>
            <select
              id="tr-reason"
              value={reasonChoice}
              onChange={(e) => setReasonChoice(e.target.value)}
            >
              {TRANSFER_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          {reasonChoice === "Other" && (
            <div className="sm-field">
              <label htmlFor="tr-note">Note</label>
              <input
                id="tr-note"
                type="text"
                maxLength={120}
                placeholder="Brief transfer reason"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
              />
            </div>
          )}

          {error && (
            <div className="sm-banner sm-banner--danger" role="alert">
              <AlertTriangle size={17} />
              <p>{error}</p>
            </div>
          )}

          <p className="cb-rule-note">
            One active batch per student. Transfers work even at full institute
            plan capacity because total active students do not increase.
            Permanent Student ID and enrollment history are preserved.
          </p>
        </div>

        <div className="sm-confirm-actions">
          <button
            type="button"
            className="sm-btn sm-btn--secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="sm-btn sm-btn--primary"
            disabled={!targetId}
            onClick={submit}
          >
            Confirm transfer
          </button>
        </div>
      </div>
    </div>
  );
}
