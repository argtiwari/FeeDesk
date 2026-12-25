"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Info,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  GUARDIAN_RELATIONS,
  checkDuplicates,
  emptyDraft,
  findGuardianMatches,
  formatIndianMobile,
  normalizeMobile,
  studentToDraft,
  todayInKolkata,
  validateStudentDraft,
  type BatchOption,
  type FieldErrors,
  type Gender,
  type GuardianRelation,
  type GuardianSuggestion,
  type StudentDraft,
  type StudentRecord,
} from "@/lib/student-types";
import {
  getBatchOccupancy,
  pickDefaultBatch,
  type AcademicSession,
  type BatchRecord,
  type ClassProgram,
} from "@/lib/classes-types";
import { StudentAvatar } from "./student-avatar";

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

type Props = {
  mode: "create" | "edit";
  student?: StudentRecord;
  institutePrefix: string;
  batches: BatchOption[];
  classRecords?: ClassProgram[];
  batchRecords?: BatchRecord[];
  sessionRecords?: AcademicSession[];
  initialClassId?: string;
  initialBatchId?: string;
  existingStudents: StudentRecord[];
  activeCount: number;
  planLimit: number;
  onSave: (draft: StudentDraft, mode: "create" | "edit", targetId?: string) => StudentRecord | null;
  onClose: () => void;
};

export function AdmissionDrawer({
  mode,
  student,
  institutePrefix,
  batches,
  classRecords,
  batchRecords,
  sessionRecords,
  initialClassId,
  initialBatchId,
  existingStudents,
  activeCount,
  planLimit,
  onSave,
  onClose,
}: Props) {
  const isEdit = mode === "edit" && Boolean(student);
  const initialDraft = useMemo(() => {
    if (isEdit && student) return studentToDraft(student);
    const d = emptyDraft(todayInKolkata());
    if (initialBatchId) d.batch_id = initialBatchId;
    return d;
  }, [isEdit, student, initialBatchId]);
  const [selectedClassId, setSelectedClassId] = useState<string>(() => {
    if (initialClassId) return initialClassId;
    if (batchRecords && student?.batch_id) {
      return batchRecords.find((b) => b.id === student.batch_id)?.class_id ?? "";
    }
    return "";
  });
  const [draft, setDraft] = useState<StudentDraft>(initialDraft);
  const [initialSnapshot, setInitialSnapshot] = useState(() =>
    JSON.stringify(initialDraft),
  );
  const [expanded, setExpanded] = useState(
    () =>
      isEdit &&
      Boolean(
        initialDraft.photo_url ||
          initialDraft.guardian_relation ||
          initialDraft.father_name ||
          initialDraft.mother_name ||
          initialDraft.alternate_mobile ||
          !initialDraft.whatsapp_same ||
          initialDraft.date_of_birth ||
          initialDraft.gender ||
          initialDraft.previous_school ||
          initialDraft.admission_number ||
          initialDraft.roll_number ||
          initialDraft.address ||
          initialDraft.remarks,
      ),
  );
  const [touched, setTouched] = useState<Partial<Record<keyof StudentDraft, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [dismissedMobile, setDismissedMobile] = useState<string>("");
  const [appliedGuardianKey, setAppliedGuardianKey] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [savedBanner, setSavedBanner] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [reuseGuardian, setReuseGuardian] = useState(false);
  const [reuseBatch, setReuseBatch] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const lockRef = useRef(false);

  const dirty = JSON.stringify(draft) !== initialSnapshot;
  const errors: FieldErrors = useMemo(
    () => validateStudentDraft(draft, todayInKolkata()),
    [draft],
  );
  const normalizedMobile = normalizeMobile(draft.mobile);
  const duplicates = useMemo(
    () => checkDuplicates(draft, existingStudents, student?.id),
    [draft, existingStudents, student?.id],
  );
  const guardianSuggestions = useMemo(
    () =>
      isEdit
        ? []
        : findGuardianMatches(draft.mobile, existingStudents, student?.id),
    [isEdit, draft.mobile, existingStudents, student?.id],
  );
  const showGuardianCard =
    !isEdit &&
    duplicates.exactMatches.length === 0 &&
    guardianSuggestions.length > 0 &&
    dismissedMobile !== normalizedMobile &&
    !appliedGuardianKey;

  const atCapacity = !isEdit && activeCount >= planLimit;
  const batchMap = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);
  const sessionStatusMap = useMemo(
    () => new Map((sessionRecords ?? []).map((s) => [s.id, s.status])),
    [sessionRecords],
  );
  const activeClassOptions = useMemo(
    () =>
      classRecords
        ? classRecords.filter((c) => {
            if (c.status !== "active") return false;
            if (sessionStatusMap.get(c.session_id) === "archived") return false;
            return (
              !batchRecords ||
              batchRecords.some((b) => b.class_id === c.id && b.status === "active")
            );
          })
        : [],
    [classRecords, batchRecords, sessionStatusMap],
  );
  const dependentBatches = useMemo(() => {
    if (!batchRecords) return [];
    return batchRecords.filter((b) => {
      if (isEdit && student && b.id === student.batch_id) return true;
      if (b.status !== "active") return false;
      if (sessionStatusMap.get(b.session_id) === "archived") return false;
      return selectedClassId ? b.class_id === selectedClassId : true;
    });
  }, [batchRecords, selectedClassId, isEdit, student, sessionStatusMap]);
  const selectedBatchRecord = batchRecords?.find((b) => b.id === draft.batch_id);
  const selectedBatchOcc = selectedBatchRecord
    ? getBatchOccupancy(selectedBatchRecord, existingStudents)
    : null;
  const batchAtCapacity =
    !isEdit && Boolean(selectedBatchOcc?.isFull);
  const saveBlocked = atCapacity || batchAtCapacity;
  const selectedBatch = batchMap.get(draft.batch_id);
  const hasQuickSummary =
    Boolean(draft.name.trim()) && Boolean(selectedBatch) && expanded;

  useEffect(() => {
    const t = setTimeout(() => {
      nameRef.current?.focus({ preventScroll: true });
    }, 40);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmDiscard) {
          setConfirmDiscard(false);
          return;
        }
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function requestClose() {
    if (dirty && !busy) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  function update<K extends keyof StudentDraft>(key: K, value: StudentDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (key === "name" || key === "mobile" || key === "batch_id") {
      setAllowDuplicate(false);
    }
    if (key === "mobile") {
      setAppliedGuardianKey("");
    }
    if (savedBanner) setSavedBanner("");
  }

  function touch(key: keyof StudentDraft) {
    setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }

  function fieldError(key: keyof StudentDraft) {
    return submitAttempted || touched[key] ? errors[key] : undefined;
  }

  // Explicit opt-in autofill: never overwrites entered guardian/contact details without consent.
  function applyGuardianSuggestion(suggestion: GuardianSuggestion) {
    setDraft((prev) => ({
      ...prev,
      guardian_name: suggestion.guardian_name,
      guardian_relation: suggestion.guardian_relation ?? prev.guardian_relation,
      father_name: suggestion.father_name ?? prev.father_name,
      mother_name: suggestion.mother_name ?? prev.mother_name,
      alternate_mobile: suggestion.alternate_mobile
        ? formatIndianMobile(suggestion.alternate_mobile)
        : prev.alternate_mobile,
      whatsapp_same: suggestion.whatsapp_same,
      whatsapp_mobile: suggestion.whatsapp_mobile
        ? formatIndianMobile(suggestion.whatsapp_mobile)
        : prev.whatsapp_mobile,
      address: suggestion.address ?? prev.address,
    }));
    setAppliedGuardianKey(suggestion.key);
  }

  function handlePhotoPick(file?: File) {
    setPhotoError("");
    if (!file) return;
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      setPhotoError("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoError("Photo must be 2 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        update("photo_url", reader.result);
      }
    };
    reader.onerror = () => setPhotoError("Couldn’t read the selected image.");
    reader.readAsDataURL(file);
  }

  function commit(addAnother: boolean) {
    if (lockRef.current || busy || saveBlocked) return;
    setSubmitAttempted(true);
    const hasErrors = Object.keys(errors).length > 0;
    if (hasErrors) {
      const firstBad = Object.keys(errors)[0] as keyof StudentDraft;
      if (
        [
          "guardian_relation",
          "father_name",
          "mother_name",
          "alternate_mobile",
          "whatsapp_mobile",
          "date_of_birth",
          "gender",
          "previous_school",
          "admission_number",
          "roll_number",
          "address",
          "remarks",
        ].includes(firstBad)
      ) {
        setExpanded(true);
      }
      requestAnimationFrame(() => {
        const el = drawerRef.current?.querySelector<HTMLElement>(
          `[data-field="${firstBad}"]`,
        );
        el?.focus();
      });
      return;
    }

    if (duplicates.exactMatches.length > 0 && !allowDuplicate) {
      requestAnimationFrame(() => {
        drawerRef.current
          ?.querySelector<HTMLElement>(".sm-dup-warning")
          ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      return;
    }

    lockRef.current = true;
    setBusy(true);
    try {
      const cleaned: StudentDraft = {
        ...draft,
        name: draft.name.trim(),
        guardian_name: draft.guardian_name.trim(),
        father_name: draft.father_name.trim(),
        mother_name: draft.mother_name.trim(),
        mobile: normalizeMobile(draft.mobile),
        alternate_mobile: draft.alternate_mobile
          ? normalizeMobile(draft.alternate_mobile)
          : "",
        whatsapp_mobile:
          !draft.whatsapp_same && draft.whatsapp_mobile
            ? normalizeMobile(draft.whatsapp_mobile)
            : "",
        admission_number: draft.admission_number.trim(),
        roll_number: draft.roll_number.trim(),
        previous_school: draft.previous_school.trim(),
        address: draft.address.trim(),
        remarks: draft.remarks.trim(),
      };
      const saved = onSave(cleaned, isEdit ? "edit" : "create", student?.id);
      if (!saved) return;

      if (addAnother && !isEdit) {
        const fresh = emptyDraft(cleaned.admitted_on);
        if (reuseGuardian) {
          fresh.guardian_name = cleaned.guardian_name;
          fresh.guardian_relation = cleaned.guardian_relation;
          fresh.father_name = cleaned.father_name;
          fresh.mother_name = cleaned.mother_name;
          fresh.mobile = formatIndianMobile(cleaned.mobile);
          fresh.alternate_mobile = cleaned.alternate_mobile
            ? formatIndianMobile(cleaned.alternate_mobile)
            : "";
          fresh.whatsapp_same = cleaned.whatsapp_same;
          fresh.whatsapp_mobile = cleaned.whatsapp_mobile
            ? formatIndianMobile(cleaned.whatsapp_mobile)
            : "";
          fresh.address = cleaned.address;
        }
        if (reuseBatch) {
          fresh.batch_id = cleaned.batch_id;
        }
        setDraft(fresh);
        setInitialSnapshot(JSON.stringify(fresh));
        setTouched({});
        setSubmitAttempted(false);
        setAllowDuplicate(false);
        setAppliedGuardianKey(reuseGuardian ? "reused" : "");
        setDismissedMobile("");
        setPhotoError("");
        setSavedBanner(
          `${saved.name} saved (${saved.student_id}). Ready for next admission.`,
        );
        drawerRef.current?.querySelector(".sm-drawer-body")?.scrollTo(0, 0);
        requestAnimationFrame(() => nameRef.current?.focus());
      } else {
        onClose();
      }
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    commit(false);
  }

  return (
    <div
      className="sm-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={drawerRef}
        className="sm-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admission-title"
      >
        <div className="sm-drawer-head">
          <button
            type="button"
            className="sm-icon-btn sm-mobile-back"
            aria-label="Back to students"
            onClick={requestClose}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="sm-drawer-title-wrap">
            <h2 id="admission-title">
              {isEdit ? "Edit student" : "Add student"}
            </h2>
          </div>
          <button
            type="button"
            className="sm-icon-btn sm-desktop-close"
            aria-label="Close"
            onClick={requestClose}
          >
            <X size={20} />
          </button>
        </div>

        <form
          className="sm-drawer-form"
          noValidate
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              commit(false);
            }
          }}
        >
          <div className="sm-drawer-body">
            {/* Smart Hybrid intro header — never promises a final ID before save */}
            <div className="sm-admission-meta">
              <div>
                <p className="sm-admission-kicker">
                  {isEdit ? "Student profile" : "Quick admission"}
                </p>
                <p className="sm-admission-sub">
                  {isEdit
                    ? `Permanent Student ID · ${student?.student_id}`
                    : "Permanent Student ID assigned automatically on save"}
                </p>
              </div>
              <div className="sm-id-preview">
                <span className="sm-id-prefix">{institutePrefix}</span>
                <strong>{isEdit ? student?.student_id : "Auto on save"}</strong>
              </div>
            </div>

            {atCapacity && (
              <div className="sm-banner sm-banner--danger" role="alert">
                <AlertTriangle size={18} />
                <div>
                  <strong>
                    Plan limit reached ({activeCount} / {planLimit})
                  </strong>
                  <p>
                    0 places available. Deactivate an inactive record or upgrade
                    the plan to admit more students.
                  </p>
                </div>
              </div>
            )}

            {savedBanner && (
              <div className="sm-banner sm-banner--success" role="status">
                <Check size={18} />
                <div>
                  <strong>Student added</strong>
                  <p>{savedBanner}</p>
                </div>
              </div>
            )}

            {/* Contextual Summary Chip when Additional Details accordion is open */}
            {hasQuickSummary && (
              <div className="sm-summary-chip">
                <StudentAvatar
                  name={draft.name}
                  seed={draft.name}
                  photoUrl={draft.photo_url || undefined}
                  size="sm"
                />
                <div className="sm-summary-chip-text">
                  <strong>{draft.name.trim()}</strong>
                  <span>{selectedBatch?.label}</span>
                </div>
                <button
                  type="button"
                  className="sm-icon-btn"
                  aria-label="Edit student name"
                  onClick={() => nameRef.current?.focus()}
                >
                  <Pencil size={16} />
                </button>
              </div>
            )}

            {/* Core Quick Admission fields */}
            <div className="sm-field-stack">
              <div className="sm-field">
                <label htmlFor="adm-name">
                  Student name{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <input
                  id="adm-name"
                  ref={nameRef}
                  data-field="name"
                  type="text"
                  autoComplete="off"
                  maxLength={100}
                  placeholder="Enter student name"
                  value={draft.name}
                  aria-invalid={Boolean(fieldError("name"))}
                  aria-describedby={fieldError("name") ? "err-name" : undefined}
                  onChange={(e) => update("name", e.target.value)}
                  onBlur={() => touch("name")}
                />
                {fieldError("name") && (
                  <p id="err-name" className="sm-field-error" role="alert">
                    {fieldError("name")}
                  </p>
                )}
              </div>

              <div className="sm-field">
                <label htmlFor="adm-mobile">
                  Mobile number{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <div
                  className={
                    "sm-phone-input" +
                    (fieldError("mobile") ? " sm-phone-input--invalid" : "")
                  }
                >
                  <span className="sm-phone-prefix" aria-hidden="true">
                    +91
                  </span>
                  <input
                    id="adm-mobile"
                    data-field="mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={15}
                    placeholder="10-digit mobile number"
                    value={draft.mobile}
                    aria-invalid={Boolean(fieldError("mobile"))}
                    aria-describedby={
                      fieldError("mobile") ? "err-mobile" : "hint-mobile"
                    }
                    onChange={(e) =>
                      update("mobile", e.target.value.replace(/[^\d\s+-]/g, ""))
                    }
                    onBlur={() => {
                      touch("mobile");
                      const digits = normalizeMobile(draft.mobile);
                      if (digits.length === 10) {
                        update("mobile", formatIndianMobile(digits));
                      }
                    }}
                  />
                </div>
                {fieldError("mobile") ? (
                  <p id="err-mobile" className="sm-field-error" role="alert">
                    {fieldError("mobile")}
                  </p>
                ) : (
                  <p id="hint-mobile" className="sm-field-hint">
                    Multiple students can share the same mobile number.
                  </p>
                )}
              </div>

              {/* Smart Guardian Autofill — requires explicit consent */}
              {showGuardianCard && (
                <div className="sm-guardian-card" role="region" aria-label="Matching guardian records">
                  <div className="sm-guardian-card-head">
                    <Users size={17} />
                    <div>
                      <strong>Existing record uses this mobile</strong>
                      <p>
                        Choose whether to reuse guardian details or enter them
                        separately.
                      </p>
                    </div>
                  </div>
                  {guardianSuggestions.map((g) => (
                    <div key={g.key} className="sm-guardian-match">
                      <div className="sm-guardian-match-info">
                        <strong>
                          {g.guardian_name}
                          {g.guardian_relation ? ` (${g.guardian_relation})` : ""}
                        </strong>
                        <ul>
                          {g.students.map((s) => (
                            <li key={s.id}>
                              {s.name} · {batchMap.get(s.batch_id)?.label ?? "—"} (
                              {s.student_id})
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="sm-guardian-match-actions">
                        <button
                          type="button"
                          className="sm-btn sm-btn--primary sm-btn--sm"
                          onClick={() => applyGuardianSuggestion(g)}
                        >
                          <UserCheck size={14} /> Use guardian details
                        </button>
                        <button
                          type="button"
                          className="sm-btn sm-btn--secondary sm-btn--sm"
                          onClick={() => setDismissedMobile(normalizedMobile)}
                        >
                          Continue separately
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {appliedGuardianKey && appliedGuardianKey !== "reused" && (
                <div className="sm-banner sm-banner--info" role="status">
                  <Check size={16} />
                  <div>
                    <strong>Guardian details copied</strong>
                    <p>
                      You can still edit any field below before saving this
                      admission.
                    </p>
                  </div>
                </div>
              )}

              {/* Exact duplicate admission warning */}
              {duplicates.exactMatches.length > 0 && (
                <div
                  className="sm-banner sm-banner--warning sm-dup-warning"
                  role="alert"
                >
                  <AlertTriangle size={18} />
                  <div>
                    <strong>Potential duplicate admission</strong>
                    <p>
                      Matches{" "}
                      {duplicates.exactMatches
                        .map((s) => {
                          const b = batchMap.get(s.batch_id)?.label;
                          return `${s.name} (${s.student_id}${b ? `, ${b}` : ""}${s.active ? "" : ", Inactive"})`;
                        })
                        .join("; ")}
                      .
                    </p>
                    <label className="sm-confirm-check">
                      <input
                        type="checkbox"
                        checked={allowDuplicate}
                        onChange={(e) => setAllowDuplicate(e.target.checked)}
                      />
                      <span>Confirm this is a separate student admission</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="sm-field">
                <label htmlFor="adm-guardian">
                  Guardian name{" "}
                  <span aria-hidden="true" className="sm-req">
                    *
                  </span>
                </label>
                <input
                  id="adm-guardian"
                  data-field="guardian_name"
                  type="text"
                  autoComplete="off"
                  maxLength={100}
                  placeholder="Enter parent or guardian name"
                  value={draft.guardian_name}
                  aria-invalid={Boolean(fieldError("guardian_name"))}
                  aria-describedby={
                    fieldError("guardian_name") ? "err-guardian" : undefined
                  }
                  onChange={(e) => update("guardian_name", e.target.value)}
                  onBlur={() => touch("guardian_name")}
                />
                {fieldError("guardian_name") && (
                  <p id="err-guardian" className="sm-field-error" role="alert">
                    {fieldError("guardian_name")}
                  </p>
                )}
              </div>

              {classRecords && batchRecords ? (
                <div className="sm-field-stack">
                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="adm-class">
                        Class / program{" "}
                        <span aria-hidden="true" className="sm-req">
                          *
                        </span>
                      </label>
                      <select
                        id="adm-class"
                        value={selectedClassId}
                        onChange={(e) => {
                          const nextClass = e.target.value;
                          setSelectedClassId(nextClass);
                          const def = nextClass
                            ? pickDefaultBatch(nextClass, batchRecords)
                            : undefined;
                          update("batch_id", def?.id ?? "");
                        }}
                      >
                        <option value="">Select class</option>
                        {activeClassOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm-field">
                      <label htmlFor="adm-batch">
                        Batch{" "}
                        <span aria-hidden="true" className="sm-req">
                          *
                        </span>
                      </label>
                      <select
                        id="adm-batch"
                        data-field="batch_id"
                        value={draft.batch_id}
                        aria-invalid={Boolean(fieldError("batch_id"))}
                        aria-describedby={
                          fieldError("batch_id") ? "err-batch" : undefined
                        }
                        onChange={(e) => {
                          const bid = e.target.value;
                          update("batch_id", bid);
                          const match = batchRecords.find((b) => b.id === bid);
                          if (match) setSelectedClassId(match.class_id);
                        }}
                        onBlur={() => touch("batch_id")}
                      >
                        <option value="">
                          {selectedClassId ? "Select batch" : "Choose class first"}
                        </option>
                        {dependentBatches.map((b) => {
                          const occ = getBatchOccupancy(b, existingStudents);
                          const fullNote =
                            !isEdit && occ.isFull ? " · Full" : "";
                          const capNote =
                            occ.capacity !== undefined
                              ? ` (${occ.activeCount}/${occ.capacity}${fullNote})`
                              : "";
                          return (
                            <option
                              key={b.id}
                              value={b.id}
                              disabled={!isEdit && occ.isFull}
                            >
                              {b.name}
                              {b.is_default ? " · Default" : ""}
                              {capNote}
                            </option>
                          );
                        })}
                      </select>
                      {fieldError("batch_id") && (
                        <p id="err-batch" className="sm-field-error" role="alert">
                          {fieldError("batch_id")}
                        </p>
                      )}
                      {batchAtCapacity && (
                        <p className="sm-field-error" role="alert">
                          This batch is full ({selectedBatchOcc?.activeCount}/
                          {selectedBatchOcc?.capacity}). Choose another batch or
                          increase its capacity.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="sm-field">
                    <label htmlFor="adm-date">
                      Admission date{" "}
                      <span aria-hidden="true" className="sm-req">
                        *
                      </span>
                    </label>
                    <input
                      id="adm-date"
                      data-field="admitted_on"
                      type="date"
                      max={todayInKolkata()}
                      value={draft.admitted_on}
                      aria-invalid={Boolean(fieldError("admitted_on"))}
                      aria-describedby={
                        fieldError("admitted_on") ? "err-date" : undefined
                      }
                      onChange={(e) => update("admitted_on", e.target.value)}
                      onBlur={() => touch("admitted_on")}
                    />
                    {fieldError("admitted_on") && (
                      <p id="err-date" className="sm-field-error" role="alert">
                        {fieldError("admitted_on")}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="sm-field-row">
                  <div className="sm-field">
                    <label htmlFor="adm-batch">
                      Class / Batch{" "}
                      <span aria-hidden="true" className="sm-req">
                        *
                      </span>
                    </label>
                    <select
                      id="adm-batch"
                      data-field="batch_id"
                      value={draft.batch_id}
                      aria-invalid={Boolean(fieldError("batch_id"))}
                      aria-describedby={
                        fieldError("batch_id") ? "err-batch" : undefined
                      }
                      onChange={(e) => update("batch_id", e.target.value)}
                      onBlur={() => touch("batch_id")}
                    >
                      <option value="">Select class / batch</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                    {fieldError("batch_id") && (
                      <p id="err-batch" className="sm-field-error" role="alert">
                        {fieldError("batch_id")}
                      </p>
                    )}
                  </div>

                  <div className="sm-field">
                    <label htmlFor="adm-date">
                      Admission date{" "}
                      <span aria-hidden="true" className="sm-req">
                        *
                      </span>
                    </label>
                    <input
                      id="adm-date"
                      data-field="admitted_on"
                      type="date"
                      max={todayInKolkata()}
                      value={draft.admitted_on}
                      aria-invalid={Boolean(fieldError("admitted_on"))}
                      aria-describedby={
                        fieldError("admitted_on") ? "err-date" : undefined
                      }
                      onChange={(e) => update("admitted_on", e.target.value)}
                      onBlur={() => touch("admitted_on")}
                    />
                    {fieldError("admitted_on") && (
                      <p id="err-date" className="sm-field-error" role="alert">
                        {fieldError("admitted_on")}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Expandable Additional Details Accordion */}
            <div className="sm-accordion">
              <button
                type="button"
                className="sm-accordion-trigger"
                aria-expanded={expanded}
                aria-controls="additional-details"
                onClick={() => setExpanded((prev) => !prev)}
              >
                <span className="sm-accordion-label">
                  {expanded ? <ChevronUp size={17} /> : <Plus size={17} />}
                  Additional details{" "}
                  <span className="sm-muted-inline">(optional)</span>
                </span>
                <ChevronDown
                  size={17}
                  className={
                    expanded ? "sm-chevron sm-chevron--open" : "sm-chevron"
                  }
                />
              </button>

              {expanded && (
                <div id="additional-details" className="sm-accordion-panel">
                  {/* Photo upload */}
                  <div className="sm-photo-row">
                    <button
                      type="button"
                      className="sm-photo-circle"
                      aria-label="Upload student photo"
                      onClick={() => photoInputRef.current?.click()}
                    >
                      {draft.photo_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={draft.photo_url} alt="Student preview" />
                      ) : (
                        <Camera size={24} />
                      )}
                    </button>
                    <div className="sm-photo-meta">
                      <strong>
                        {draft.photo_url
                          ? "Student photo ready"
                          : "Upload student photo"}
                      </strong>
                      <p>Clear face photo (JPG, PNG or WebP · max 2 MB)</p>
                      <div className="sm-photo-actions">
                        <button
                          type="button"
                          className="sm-text-btn"
                          onClick={() => photoInputRef.current?.click()}
                        >
                          {draft.photo_url ? "Change photo" : "Choose photo"}
                        </button>
                        {draft.photo_url && (
                          <button
                            type="button"
                            className="sm-text-btn sm-text-btn--danger"
                            onClick={() => update("photo_url", "")}
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        )}
                      </div>
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        hidden
                        onChange={(e) => {
                          handlePhotoPick(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                      {photoError && (
                        <p className="sm-field-error" role="alert">
                          {photoError}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Identifiers clearly distinguished */}
                  <div className="sm-id-legend">
                    <Info size={14} aria-hidden="true" />
                    <span>
                      <strong>Student ID</strong> is permanent &amp; auto-assigned.{" "}
                      <strong>Admission No.</strong> is institute-defined.{" "}
                      <strong>Roll No.</strong> is for this class/session.
                    </span>
                  </div>

                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="adm-no">Admission number</label>
                      <input
                        id="adm-no"
                        data-field="admission_number"
                        type="text"
                        maxLength={40}
                        placeholder="e.g. ADM-2026-040"
                        value={draft.admission_number}
                        onChange={(e) =>
                          update("admission_number", e.target.value)
                        }
                      />
                      {fieldError("admission_number") && (
                        <p className="sm-field-error" role="alert">
                          {fieldError("admission_number")}
                        </p>
                      )}
                    </div>

                    <div className="sm-field">
                      <label htmlFor="adm-roll">Roll number</label>
                      <input
                        id="adm-roll"
                        data-field="roll_number"
                        type="text"
                        maxLength={30}
                        placeholder="e.g. 101"
                        value={draft.roll_number}
                        onChange={(e) => update("roll_number", e.target.value)}
                      />
                      {fieldError("roll_number") && (
                        <p className="sm-field-error" role="alert">
                          {fieldError("roll_number")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="adm-relation">Guardian relationship</label>
                      <select
                        id="adm-relation"
                        data-field="guardian_relation"
                        value={draft.guardian_relation}
                        onChange={(e) =>
                          update(
                            "guardian_relation",
                            e.target.value as GuardianRelation,
                          )
                        }
                      >
                        <option value="">Select relation</option>
                        {GUARDIAN_RELATIONS.map((rel) => (
                          <option key={rel} value={rel}>
                            {rel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm-field">
                      <label htmlFor="adm-alt">Alternate mobile</label>
                      <input
                        id="adm-alt"
                        data-field="alternate_mobile"
                        type="tel"
                        inputMode="numeric"
                        maxLength={15}
                        placeholder="Optional backup number"
                        value={draft.alternate_mobile}
                        aria-invalid={Boolean(fieldError("alternate_mobile"))}
                        onChange={(e) =>
                          update(
                            "alternate_mobile",
                            e.target.value.replace(/[^\d\s+-]/g, ""),
                          )
                        }
                        onBlur={() => touch("alternate_mobile")}
                      />
                      {fieldError("alternate_mobile") && (
                        <p className="sm-field-error" role="alert">
                          {fieldError("alternate_mobile")}
                        </p>
                      )}
                    </div>
                  </div>

                  <label className="sm-confirm-check sm-inline-check">
                    <input
                      type="checkbox"
                      checked={draft.whatsapp_same}
                      onChange={(e) =>
                        update("whatsapp_same", e.target.checked)
                      }
                    />
                    <span>WhatsApp number is the same as primary mobile</span>
                  </label>

                  {!draft.whatsapp_same && (
                    <div className="sm-field">
                      <label htmlFor="adm-wa">WhatsApp number</label>
                      <input
                        id="adm-wa"
                        data-field="whatsapp_mobile"
                        type="tel"
                        inputMode="numeric"
                        maxLength={15}
                        placeholder="10-digit WhatsApp number"
                        value={draft.whatsapp_mobile}
                        aria-invalid={Boolean(fieldError("whatsapp_mobile"))}
                        onChange={(e) =>
                          update(
                            "whatsapp_mobile",
                            e.target.value.replace(/[^\d\s+-]/g, ""),
                          )
                        }
                        onBlur={() => touch("whatsapp_mobile")}
                      />
                      {fieldError("whatsapp_mobile") && (
                        <p className="sm-field-error" role="alert">
                          {fieldError("whatsapp_mobile")}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="adm-father">Father’s name</label>
                      <input
                        id="adm-father"
                        data-field="father_name"
                        type="text"
                        maxLength={100}
                        placeholder="Optional"
                        value={draft.father_name}
                        onChange={(e) => update("father_name", e.target.value)}
                      />
                    </div>
                    <div className="sm-field">
                      <label htmlFor="adm-mother">Mother’s name</label>
                      <input
                        id="adm-mother"
                        data-field="mother_name"
                        type="text"
                        maxLength={100}
                        placeholder="Optional"
                        value={draft.mother_name}
                        onChange={(e) => update("mother_name", e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="sm-field-row">
                    <div className="sm-field">
                      <label htmlFor="adm-dob">Date of birth</label>
                      <input
                        id="adm-dob"
                        data-field="date_of_birth"
                        type="date"
                        max={todayInKolkata()}
                        value={draft.date_of_birth}
                        aria-invalid={Boolean(fieldError("date_of_birth"))}
                        onChange={(e) =>
                          update("date_of_birth", e.target.value)
                        }
                        onBlur={() => touch("date_of_birth")}
                      />
                      {fieldError("date_of_birth") && (
                        <p className="sm-field-error" role="alert">
                          {fieldError("date_of_birth")}
                        </p>
                      )}
                    </div>

                    <div className="sm-field">
                      <label htmlFor="adm-gender">Gender</label>
                      <select
                        id="adm-gender"
                        data-field="gender"
                        value={draft.gender}
                        onChange={(e) =>
                          update("gender", e.target.value as Gender)
                        }
                      >
                        <option value="">Prefer not to say</option>
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div className="sm-field">
                    <label htmlFor="adm-prev-school">
                      Previous school / institute
                    </label>
                    <input
                      id="adm-prev-school"
                      data-field="previous_school"
                      type="text"
                      maxLength={120}
                      placeholder="Optional"
                      value={draft.previous_school}
                      onChange={(e) =>
                        update("previous_school", e.target.value)
                      }
                    />
                  </div>

                  <div className="sm-field">
                    <label htmlFor="adm-address">Address</label>
                    <textarea
                      id="adm-address"
                      data-field="address"
                      rows={2}
                      maxLength={300}
                      placeholder="House / street, locality, city, PIN"
                      value={draft.address}
                      onChange={(e) => update("address", e.target.value)}
                    />
                  </div>

                  <div className="sm-field">
                    <label htmlFor="adm-remarks">Remarks</label>
                    <textarea
                      id="adm-remarks"
                      data-field="remarks"
                      rows={2}
                      maxLength={400}
                      placeholder="e.g. Trial player, morning batch preference"
                      value={draft.remarks}
                      onChange={(e) => update("remarks", e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            {!isEdit && (
              <div className="sm-reuse-group">
                <p>When using “Save &amp; add another”:</p>
                <label className="sm-sibling-toggle">
                  <input
                    type="checkbox"
                    checked={reuseGuardian}
                    onChange={(e) => setReuseGuardian(e.target.checked)}
                  />
                  <span>Reuse guardian details</span>
                </label>
                <label className="sm-sibling-toggle">
                  <input
                    type="checkbox"
                    checked={reuseBatch}
                    onChange={(e) => setReuseBatch(e.target.checked)}
                  />
                  <span>Reuse selected class / batch</span>
                </label>
              </div>
            )}
          </div>

          <div className="sm-drawer-foot">
            {!isEdit && (
              <button
                type="button"
                className="sm-btn sm-btn--secondary sm-btn-add-another"
                disabled={busy || saveBlocked}
                onClick={() => commit(true)}
              >
                Save &amp; add another
              </button>
            )}
            <button
              type="submit"
              className="sm-btn sm-btn--primary sm-btn-save"
              disabled={busy || saveBlocked}
            >
              {busy
                ? "Saving…"
                : isEdit
                  ? "Save changes"
                  : "Save student"}
            </button>
          </div>
        </form>

        {/* Unsaved changes confirmation dialog */}
        {confirmDiscard && (
          <div className="sm-confirm-backdrop" role="presentation">
            <div
              className="sm-confirm-card"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="discard-title"
            >
              <h3 id="discard-title">Discard unsaved changes?</h3>
              <p>
                You have entered details that haven’t been saved yet. Leaving now
                will clear them.
              </p>
              <div className="sm-confirm-actions">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className="sm-btn sm-btn--danger"
                  onClick={() => {
                    setConfirmDiscard(false);
                    onClose();
                  }}
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
