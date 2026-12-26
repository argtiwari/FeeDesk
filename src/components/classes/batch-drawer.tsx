"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, X } from "lucide-react";
import {
  WEEKDAYS,
  formatPaiseINR,
  paiseToRupeesInput,
  validateBatchDraft,
  type BatchDraft,
  type BatchRecord,
  type ClassProgram,
  type Weekday,
} from "@/lib/classes-types";
import type { StudentRecord } from "@/lib/student-types";

type Props = {
  mode: "create" | "edit";
  batch?: BatchRecord;
  defaultClassId: string;
  classes: ClassProgram[];
  existingBatches: BatchRecord[];
  students: StudentRecord[];
  onSave: (draft: BatchDraft, editId?: string) => void;
  onClose: () => void;
};

export function BatchDrawer({
  mode,
  batch,
  defaultClassId,
  classes,
  existingBatches,
  students,
  onSave,
  onClose,
}: Props) {
  const isEdit = mode === "edit" && Boolean(batch);
  const initialClassId = batch?.class_id ?? defaultClassId;
  const initialClass = classes.find((c) => c.id === initialClassId);

  const [draft, setDraft] = useState<BatchDraft>(() => ({
    class_id: initialClassId,
    session_id: batch?.session_id ?? initialClass?.session_id ?? "",
    name: batch?.name ?? "",
    start_time: batch?.start_time ?? "",
    end_time: batch?.end_time ?? "",
    days: batch?.days ?? [],
    capacity: batch?.capacity !== undefined ? String(batch.capacity) : "",
    monthly_fee_rupees: paiseToRupeesInput(batch?.monthly_fee_paise),
  }));
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const errors = validateBatchDraft(
    draft,
    existingBatches,
    students,
    batch?.id,
  );
  const parentClass = classes.find((c) => c.id === draft.class_id);
  const activeEnrolled = batch
    ? students.filter((s) => s.active && s.batch_id === batch.id).length
    : 0;

  function toggleDay(day: Weekday) {
    setDraft((prev) => ({
      ...prev,
      days: prev.days.includes(day)
        ? prev.days.filter((d) => d !== day)
        : WEEKDAYS.filter((w) => w === day || prev.days.includes(w)),
    }));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    onSave(draft, batch?.id);
    onClose();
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
        className="sm-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-drawer-title"
      >
        <div className="sm-drawer-head">
          <button
            type="button"
            className="sm-icon-btn sm-mobile-back"
            aria-label="Back to classes"
            onClick={onClose}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="sm-drawer-title-wrap">
            <h2 id="batch-drawer-title">
              {isEdit ? "Edit batch" : "Add batch"}
            </h2>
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

        <form className="sm-drawer-form" noValidate onSubmit={submit}>
          <div className="sm-drawer-body">
            <div className="sm-field-stack">
              <div className="sm-field">
                <label htmlFor="bat-class">Class / program</label>
                <select
                  id="bat-class"
                  disabled={isEdit}
                  value={draft.class_id}
                  onChange={(e) => {
                    const cls = classes.find((c) => c.id === e.target.value);
                    setDraft((p) => ({
                      ...p,
                      class_id: e.target.value,
                      session_id: cls?.session_id ?? p.session_id,
                    }));
                  }}
                >
                  {classes
                    .filter(
                      (c) => c.status === "active" || c.id === batch?.class_id,
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>

              <div className="sm-field">
                <label htmlFor="bat-name">
                  Batch name{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <input
                  id="bat-name"
                  ref={nameRef}
                  type="text"
                  maxLength={60}
                  placeholder="e.g. Morning 7 AM, Weekend Batch, U-16 Boys"
                  value={draft.name}
                  aria-invalid={Boolean(touched && errors.name)}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, name: e.target.value }))
                  }
                />
                {touched && errors.name && (
                  <p className="sm-field-error" role="alert">
                    {errors.name}
                  </p>
                )}
              </div>

              <div className="sm-field">
                <span className="cb-field-label">
                  Weekly schedule (optional)
                </span>
                <div
                  className="cb-day-chips"
                  role="group"
                  aria-label="Weekly schedule days"
                >
                  {WEEKDAYS.map((day) => {
                    const active = draft.days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={active}
                        className={active ? "is-active" : ""}
                        onClick={() => toggleDay(day)}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="sm-field-row">
                <div className="sm-field">
                  <label htmlFor="bat-start">Start time</label>
                  <input
                    id="bat-start"
                    type="time"
                    value={draft.start_time}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, start_time: e.target.value }))
                    }
                  />
                </div>
                <div className="sm-field">
                  <label htmlFor="bat-end">End time</label>
                  <input
                    id="bat-end"
                    type="time"
                    value={draft.end_time}
                    aria-invalid={Boolean(touched && errors.end_time)}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, end_time: e.target.value }))
                    }
                  />
                </div>
              </div>
              {touched && errors.end_time && (
                <p className="sm-field-error" role="alert">
                  {errors.end_time}
                </p>
              )}

              <div className="sm-field-row">
                <div className="sm-field">
                  <label htmlFor="bat-cap">Capacity (optional)</label>
                  <input
                    id="bat-cap"
                    type="number"
                    inputMode="numeric"
                    min={Math.max(1, activeEnrolled)}
                    placeholder="Unlimited"
                    value={draft.capacity}
                    aria-invalid={Boolean(touched && errors.capacity)}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, capacity: e.target.value }))
                    }
                  />
                  {touched && errors.capacity ? (
                    <p className="sm-field-error" role="alert">
                      {errors.capacity}
                    </p>
                  ) : isEdit && activeEnrolled > 0 ? (
                    <p className="sm-field-hint">
                      {activeEnrolled} active student
                      {activeEnrolled === 1 ? "" : "s"} currently enrolled.
                    </p>
                  ) : null}
                </div>

                <div className="sm-field">
                  <label htmlFor="bat-fee">Fee override (₹ · optional)</label>
                  <input
                    id="bat-fee"
                    type="text"
                    inputMode="decimal"
                    placeholder={
                      parentClass?.monthly_fee_paise !== undefined
                        ? `Class: ${formatPaiseINR(parentClass.monthly_fee_paise)}`
                        : "Optional"
                    }
                    value={draft.monthly_fee_rupees}
                    aria-invalid={Boolean(touched && errors.monthly_fee_rupees)}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        monthly_fee_rupees: e.target.value,
                      }))
                    }
                  />
                  {touched && errors.monthly_fee_rupees && (
                    <p className="sm-field-error" role="alert">
                      {errors.monthly_fee_rupees}
                    </p>
                  )}
                </div>
              </div>
              <p className="sm-field-hint">
                Optional override for this batch. Leave blank to use the class
                default fee. Preview only — does not generate invoices or dues.
              </p>
            </div>
          </div>

          <div className="sm-drawer-foot">
            <button
              type="button"
              className="sm-btn sm-btn--secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="submit" className="sm-btn sm-btn--primary">
              {isEdit ? "Save changes" : "Create batch"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
