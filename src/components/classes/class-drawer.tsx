"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Info, X } from "lucide-react";
import {
  paiseToRupeesInput,
  validateClassDraft,
  type AcademicSession,
  type ClassDraft,
  type ClassProgram,
} from "@/lib/classes-types";

type Props = {
  mode: "create" | "edit";
  cls?: ClassProgram;
  sessions: AcademicSession[];
  defaultSessionId: string;
  existingClasses: ClassProgram[];
  onSave: (draft: ClassDraft, editId?: string) => void;
  onClose: () => void;
};

export function ClassDrawer({
  mode,
  cls,
  sessions,
  defaultSessionId,
  existingClasses,
  onSave,
  onClose,
}: Props) {
  const isEdit = mode === "edit" && Boolean(cls);
  const [draft, setDraft] = useState<ClassDraft>(() => ({
    name: cls?.name ?? "",
    description: cls?.description ?? "",
    session_id: cls?.session_id ?? defaultSessionId,
    monthly_fee_rupees: paiseToRupeesInput(cls?.monthly_fee_paise),
    auto_create_batch: true,
    default_batch_name: "Main batch",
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

  const errors = validateClassDraft(draft, existingClasses, cls?.id);

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    onSave(draft, cls?.id);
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
        aria-labelledby="class-drawer-title"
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
            <h2 id="class-drawer-title">
              {isEdit ? "Edit class" : "Create class / program"}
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
                <label htmlFor="cls-session">
                  Academic session{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <select
                  id="cls-session"
                  disabled={isEdit}
                  value={draft.session_id}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, session_id: e.target.value }))
                  }
                >
                  {sessions
                    .filter(
                      (s) =>
                        s.status !== "archived" || s.id === cls?.session_id,
                    )
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.kind === "ongoing" ? "Rolling" : s.status})
                      </option>
                    ))}
                </select>
                {touched && errors.session_id && (
                  <p className="sm-field-error" role="alert">
                    {errors.session_id}
                  </p>
                )}
              </div>

              <div className="sm-field">
                <label htmlFor="cls-name">
                  Class / program name{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <input
                  id="cls-name"
                  ref={nameRef}
                  type="text"
                  maxLength={80}
                  placeholder="e.g. Class 10 Maths, Senior Youth, Basic Computer"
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
                <label htmlFor="cls-desc">Description (optional)</label>
                <textarea
                  id="cls-desc"
                  rows={2}
                  maxLength={240}
                  placeholder="Short note on age group, syllabus or coaching focus"
                  value={draft.description}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, description: e.target.value }))
                  }
                />
                {touched && errors.description && (
                  <p className="sm-field-error" role="alert">
                    {errors.description}
                  </p>
                )}
              </div>

              <div className="sm-field">
                <label htmlFor="cls-fee">
                  Monthly fee preview (₹ · optional)
                </label>
                <input
                  id="cls-fee"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 2500"
                  value={draft.monthly_fee_rupees}
                  aria-invalid={Boolean(touched && errors.monthly_fee_rupees)}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      monthly_fee_rupees: e.target.value,
                    }))
                  }
                />
                {touched && errors.monthly_fee_rupees ? (
                  <p className="sm-field-error" role="alert">
                    {errors.monthly_fee_rupees}
                  </p>
                ) : (
                  <p className="sm-field-hint">
                    Default monthly fee for batches in this class. Preview only
                    — does not generate invoices or dues.
                  </p>
                )}
              </div>

              {!isEdit && (
                <div className="cb-default-batch-box">
                  <label className="sm-confirm-check sm-inline-check">
                    <input
                      type="checkbox"
                      checked={draft.auto_create_batch}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          auto_create_batch: e.target.checked,
                        }))
                      }
                    />
                    <span>
                      Create a default batch automatically so you can admit
                      students right away
                    </span>
                  </label>
                  {draft.auto_create_batch && (
                    <div className="sm-field cb-sub-field">
                      <label htmlFor="cls-default-batch">
                        Default batch name
                      </label>
                      <input
                        id="cls-default-batch"
                        type="text"
                        maxLength={60}
                        placeholder="Main batch"
                        value={draft.default_batch_name}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            default_batch_name: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                  <p className="cb-helper-inline">
                    <Info size={14} aria-hidden="true" />
                    Great for tuition teachers and small institutes — you can
                    add more batches anytime later.
                  </p>
                </div>
              )}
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
              {isEdit ? "Save changes" : "Create class"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
