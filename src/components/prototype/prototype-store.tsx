"use client";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createPrototypeBatches,
  createPrototypeClasses,
  createPrototypeSessions,
} from "@/lib/classes-prototype";
import {
  checkAdmissionCapacity,
  checkBulkBatchCapacity,
  formatBatchTransferLabel,
  parseRupeesToPaise,
  validateTransfer,
  validateClassDraft,
  validateBatchDraft,
  type AcademicSession,
  type BatchDraft,
  type BatchRecord,
  type ClassDraft,
  type ClassProgram,
} from "@/lib/classes-types";
import type { BatchOptionLike } from "./store-helpers";
import {
  createPrototypeStudents,
  INITIAL_LAST_STUDENT_NUMBER,
  PROTOTYPE_INSTITUTE,
  PROTOTYPE_PLAN,
} from "@/lib/student-prototype";
import {
  nextStudentCode,
  normalizeMobile,
  todayInKolkata,
  type BatchOption,
  type StudentDraft,
  type StudentRecord,
  type UserRole,
} from "@/lib/student-types";

export type PrototypeStore = {
  role: UserRole;
  setRole: (role: UserRole) => void;
  sessions: AcademicSession[];
  classes: ClassProgram[];
  batches: BatchRecord[];
  students: StudentRecord[];
  batchOptions: BatchOption[];
  batchMap: Map<string, BatchOption>;
  classMap: Map<string, ClassProgram>;
  sessionMap: Map<string, AcademicSession>;
  activeStudentCount: number;
  planLimit: number;
  saveStudent: (
    draft: StudentDraft,
    mode: "create" | "edit",
    targetId?: string,
  ) => StudentRecord | null;
  bulkImportStudents: (drafts: StudentDraft[]) => number;
  deactivateStudent: (
    student: StudentRecord,
    date: string,
    reason: string,
  ) => void;
  reactivateStudent: (student: StudentRecord) => void;
  transferStudent: (
    studentId: string,
    targetBatchId: string,
    effectiveDate: string,
    reason: string,
  ) => StudentRecord | null;
  saveClass: (draft: ClassDraft, editId?: string) => void;
  archiveClass: (classId: string) => void;
  restoreClass: (classId: string) => void;
  saveBatch: (draft: BatchDraft, editId?: string) => void;
  archiveBatch: (batchId: string) => void;
  restoreBatch: (batchId: string) => void;
  toast: string;
  showToast: (msg: string) => void;
};

const StoreContext = createContext<PrototypeStore | null>(null);

export function PrototypeProvider({ children }: { children: ReactNode }) {
  const [role, setRoleState] = useState<UserRole>("admin");
  const [sessions] = useState<AcademicSession[]>(() =>
    createPrototypeSessions(),
  );
  const [classes, setClasses] = useState<ClassProgram[]>(() =>
    createPrototypeClasses(),
  );
  const [batches, setBatches] = useState<BatchRecord[]>(() =>
    createPrototypeBatches(),
  );
  const [students, setStudents] = useState<StudentRecord[]>(() =>
    createPrototypeStudents(),
  );
  const [lastNumber, setLastNumber] = useState(INITIAL_LAST_STUDENT_NUMBER);
  const [toast, setToast] = useState("");
  const [toastTimer, setToastTimer] = useState<
    ReturnType<typeof setTimeout> | undefined
  >(undefined);

  const showToast = useCallback(
    (msg: string) => {
      setToast(msg);
      if (toastTimer) clearTimeout(toastTimer);
      setToastTimer(setTimeout(() => setToast(""), 3800));
    },
    [toastTimer],
  );

  const setRole = useCallback(
    (next: UserRole) => {
      setRoleState(next);
      showToast(
        `Viewing as ${next === "admin" ? "Institute Admin" : "Accountant (view & admit only)"}.`,
      );
    },
    [showToast],
  );

  const sessionMap = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions],
  );
  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes],
  );

  const batchOptions = useMemo<BatchOption[]>(() => {
    return batches.map((b) => {
      const cls = classMap.get(b.class_id);
      const sess = sessionMap.get(b.session_id);
      const opt: BatchOptionLike = {
        id: b.id,
        className: cls?.name ?? "Unassigned",
        name: b.name,
        sessionName: sess?.name ?? "—",
        label: batches.some(
          (other) =>
            other.id !== b.id &&
            other.name.toLowerCase() === b.name.toLowerCase(),
        )
          ? formatBatchTransferLabel(cls, b, sess)
          : b.name,
      };
      return opt;
    });
  }, [batches, classMap, sessionMap]);

  const batchMap = useMemo(
    () => new Map(batchOptions.map((b) => [b.id, b])),
    [batchOptions],
  );

  const activeStudentCount = useMemo(
    () => students.filter((s) => s.active).length,
    [students],
  );

  const saveStudent = useCallback(
    (
      draft: StudentDraft,
      mode: "create" | "edit",
      targetId?: string,
    ): StudentRecord | null => {
      const nowIso = new Date().toISOString();
      const today = todayInKolkata();
      const targetBatch = batches.find((b) => b.id === draft.batch_id);
      const targetClass = targetBatch
        ? classes.find((c) => c.id === targetBatch.class_id)
        : undefined;
      const targetSession = targetBatch
        ? sessions.find((s) => s.id === targetBatch.session_id)
        : undefined;

      if (mode === "edit") {
        if (role !== "admin" || !targetId) return null;
        const existingStudent = students.find((s) => s.id === targetId);
        if (!existingStudent) return null;
        const reassigned = existingStudent.batch_id !== draft.batch_id;
        if (
          reassigned &&
          (existingStudent.active ||
            !targetBatch ||
            !targetClass ||
            !targetSession ||
            targetBatch.status !== "active" ||
            targetClass.status !== "active" ||
            targetSession.status === "archived")
        )
          return null;
        const updated: StudentRecord = {
          ...existingStudent,
          name: draft.name,
          guardian_name: draft.guardian_name,
          guardian_relation: draft.guardian_relation || undefined,
          father_name: draft.father_name || undefined,
          mother_name: draft.mother_name || undefined,
          mobile: draft.mobile,
          alternate_mobile: draft.alternate_mobile || undefined,
          whatsapp_same: draft.whatsapp_same,
          whatsapp_mobile:
            !draft.whatsapp_same && draft.whatsapp_mobile
              ? draft.whatsapp_mobile
              : undefined,
          batch_id: draft.batch_id,
          admitted_on: draft.admitted_on,
          admission_number: draft.admission_number || undefined,
          roll_number: draft.roll_number || undefined,
          date_of_birth: draft.date_of_birth || undefined,
          gender: draft.gender || undefined,
          previous_school: draft.previous_school || undefined,
          address: draft.address || undefined,
          remarks: draft.remarks || undefined,
          updated_at: nowIso,
          history: [
            {
              id: "evt-" + crypto.randomUUID(),
              date: today,
              action: "Updated",
              note: reassigned
                ? `Reassigned inactive student from ${batchMap.get(existingStudent.batch_id)?.label} to ${batchMap.get(draft.batch_id)?.label}.`
                : "Student details updated.",
              actor: PROTOTYPE_INSTITUTE.userName,
            },
            ...(existingStudent.history ?? []),
          ],
        };
        setStudents((prev) =>
          prev.map((row) => (row.id === targetId ? updated : row)),
        );
        showToast(`Updated ${draft.name}’s profile.`);
        return updated;
      }

      const cap = checkAdmissionCapacity(
        targetBatch,
        targetClass,
        targetSession,
        students,
        activeStudentCount,
        PROTOTYPE_PLAN.studentLimit,
      );
      if (!cap.ok) {
        showToast(cap.reason);
        return null;
      }

      const { code, nextNumber } = nextStudentCode(students, lastNumber);
      const batchLabel = formatBatchTransferLabel(
        targetClass,
        targetBatch,
        targetSession,
      );
      const created: StudentRecord = {
        id: "proto-stu-" + crypto.randomUUID(),
        student_id: code,
        name: draft.name,
        guardian_name: draft.guardian_name,
        guardian_relation: draft.guardian_relation || undefined,
        father_name: draft.father_name || undefined,
        mother_name: draft.mother_name || undefined,
        mobile: draft.mobile,
        alternate_mobile: draft.alternate_mobile || undefined,
        whatsapp_same: draft.whatsapp_same,
        whatsapp_mobile:
          !draft.whatsapp_same && draft.whatsapp_mobile
            ? draft.whatsapp_mobile
            : undefined,
        batch_id: draft.batch_id,
        admitted_on: draft.admitted_on,
        admission_number: draft.admission_number || undefined,
        roll_number: draft.roll_number || undefined,
        active: true,
        date_of_birth: draft.date_of_birth || undefined,
        gender: draft.gender || undefined,
        previous_school: draft.previous_school || undefined,
        address: draft.address || undefined,
        remarks: draft.remarks || undefined,
        created_at: nowIso,
        updated_at: nowIso,
        history: [
          {
            id: "evt-" + crypto.randomUUID(),
            date: draft.admitted_on,
            action: "Admitted",
            note: `Enrolled in ${batchLabel}.`,
            actor: PROTOTYPE_INSTITUTE.userName,
          },
        ],
      };
      setStudents((prev) => [created, ...prev]);
      setLastNumber(nextNumber);
      showToast(`Added ${created.name} (${created.student_id}).`);
      return created;
    },
    [
      role,
      batchMap,
      students,
      batches,
      classes,
      sessions,
      activeStudentCount,
      lastNumber,
      showToast,
    ],
  );

  const bulkImportStudents = useCallback(
    (drafts: StudentDraft[]): number => {
      if (role !== "admin") return 0;
      const check = checkBulkBatchCapacity(
        drafts.map((d) => d.batch_id),
        batches,
        classes,
        students,
        activeStudentCount,
        PROTOTYPE_PLAN.studentLimit,
      );
      if (check.exceedsPlanLimit) {
        showToast(
          `Import blocked: exceeds institute plan limit by ${check.planOverflow} seat(s).`,
        );
        return 0;
      }
      if (check.batchOverflows.length > 0) {
        const first = check.batchOverflows[0];
        showToast(
          `Import blocked: ${first.batchLabel} would exceed capacity (${first.current + first.adding}/${first.capacity}).`,
        );
        return 0;
      }
      const closedTarget = drafts.find((d) => {
        const b = batches.find((x) => x.id === d.batch_id);
        const c = b ? classes.find((x) => x.id === b.class_id) : undefined;
        const s = b ? sessions.find((x) => x.id === b.session_id) : undefined;
        return (
          !b ||
          !c ||
          !s ||
          c.session_id !== s.id ||
          b.status !== "active" ||
          c.status !== "active" ||
          s.status === "archived"
        );
      });
      if (closedTarget) {
        showToast(
          "Import blocked: one or more rows target an archived class, batch, or session.",
        );
        return 0;
      }

      const nowIso = new Date().toISOString();
      let seq = lastNumber;
      const pool: Pick<StudentRecord, "student_id">[] = [...students];
      const added: StudentRecord[] = [];
      for (const draft of drafts) {
        const next = nextStudentCode(pool, seq);
        seq = next.nextNumber;
        const b = batches.find((x) => x.id === draft.batch_id);
        const c = b ? classes.find((x) => x.id === b.class_id) : undefined;
        const s = b ? sessions.find((x) => x.id === b.session_id) : undefined;
        const rec: StudentRecord = {
          id: "proto-imp-" + crypto.randomUUID(),
          student_id: next.code,
          name: draft.name,
          guardian_name: draft.guardian_name,
          guardian_relation: draft.guardian_relation || undefined,
          father_name: draft.father_name || undefined,
          mother_name: draft.mother_name || undefined,
          mobile: normalizeMobile(draft.mobile),
          alternate_mobile: draft.alternate_mobile
            ? normalizeMobile(draft.alternate_mobile)
            : undefined,
          whatsapp_same: true,
          batch_id: draft.batch_id,
          admitted_on: draft.admitted_on,
          admission_number: draft.admission_number || undefined,
          roll_number: draft.roll_number || undefined,
          active: true,
          date_of_birth: draft.date_of_birth || undefined,
          gender: draft.gender || undefined,
          previous_school: draft.previous_school || undefined,
          address: draft.address || undefined,
          remarks: draft.remarks || undefined,
          created_at: nowIso,
          updated_at: nowIso,
          history: [
            {
              id: "evt-" + crypto.randomUUID(),
              date: draft.admitted_on,
              action: "Imported",
              note: `Imported via CSV into ${formatBatchTransferLabel(c, b, s)}.`,
              actor: PROTOTYPE_INSTITUTE.userName,
            },
          ],
        };
        pool.push(rec);
        added.push(rec);
      }
      setStudents((prev) => [...added.reverse(), ...prev]);
      setLastNumber(seq);
      showToast(
        `Imported ${added.length} student${added.length === 1 ? "" : "s"}.`,
      );
      return added.length;
    },
    [
      role,
      students,
      batches,
      classes,
      sessions,
      activeStudentCount,
      lastNumber,
      showToast,
    ],
  );

  const deactivateStudent = useCallback(
    (student: StudentRecord, date: string, reason: string) => {
      if (role !== "admin") return;
      setStudents((prev) =>
        prev.map((s) =>
          s.id === student.id
            ? {
                ...s,
                active: false,
                deactivated_on: date,
                deactivation_reason: reason,
                updated_at: new Date().toISOString(),
                history: [
                  {
                    id: "evt-" + crypto.randomUUID(),
                    date,
                    action: "Deactivated",
                    note: reason,
                    actor: PROTOTYPE_INSTITUTE.userName,
                  },
                  ...(s.history ?? []),
                ],
              }
            : s,
        ),
      );
      showToast(`${student.name} moved to Inactive. History retained.`);
    },
    [role, showToast],
  );

  const reactivateStudent = useCallback(
    (student: StudentRecord) => {
      if (role !== "admin") return;
      const targetBatch = batches.find((b) => b.id === student.batch_id);
      const targetClass = targetBatch
        ? classes.find((c) => c.id === targetBatch.class_id)
        : undefined;
      const targetSession = targetBatch
        ? sessions.find((s) => s.id === targetBatch.session_id)
        : undefined;
      const cap = checkAdmissionCapacity(
        targetBatch,
        targetClass,
        targetSession,
        students,
        activeStudentCount,
        PROTOTYPE_PLAN.studentLimit,
      );
      if (!cap.ok) {
        showToast(`Cannot reactivate ${student.name}: ${cap.reason}`);
        return;
      }
      const today = todayInKolkata();
      setStudents((prev) =>
        prev.map((s) =>
          s.id === student.id
            ? {
                ...s,
                active: true,
                deactivated_on: undefined,
                deactivation_reason: undefined,
                updated_at: new Date().toISOString(),
                history: [
                  {
                    id: "evt-" + crypto.randomUUID(),
                    date: today,
                    action: "Reactivated",
                    note: `Returned to active enrollment in ${formatBatchTransferLabel(targetClass, targetBatch, targetSession)}.`,
                    actor: PROTOTYPE_INSTITUTE.userName,
                  },
                  ...(s.history ?? []),
                ],
              }
            : s,
        ),
      );
      showToast(`${student.name} reactivated.`);
    },
    [role, batches, classes, sessions, students, activeStudentCount, showToast],
  );

  const transferStudent = useCallback(
    (
      studentId: string,
      targetBatchId: string,
      effectiveDate: string,
      reason: string,
    ): StudentRecord | null => {
      if (role !== "admin") return null;
      const existing = students.find((s) => s.id === studentId);
      if (!existing) return null;
      const target = batches.find((b) => b.id === targetBatchId);
      const targetClass = target ? classMap.get(target.class_id) : undefined;
      const targetSession = target
        ? sessionMap.get(target.session_id)
        : undefined;
      const issue = validateTransfer(
        existing,
        target,
        students,
        effectiveDate,
        todayInKolkata(),
        { targetClass, targetSession },
      );
      if (issue || !target) {
        showToast(issue ?? "Cannot transfer student.");
        return null;
      }
      const fromBatch = batches.find((b) => b.id === existing.batch_id);
      const fromClass = fromBatch
        ? classMap.get(fromBatch.class_id)
        : undefined;
      const fromSession = fromBatch
        ? sessionMap.get(fromBatch.session_id)
        : undefined;
      const fromLabel = formatBatchTransferLabel(
        fromClass,
        fromBatch,
        fromSession,
      );
      const toLabel = formatBatchTransferLabel(
        targetClass,
        target,
        targetSession,
      );

      const note = reason
        ? `From ${fromLabel} to ${toLabel} — ${reason}`
        : `From ${fromLabel} to ${toLabel}`;
      const updated: StudentRecord = {
        ...existing,
        batch_id: targetBatchId,
        updated_at: new Date().toISOString(),
        history: [
          {
            id: "evt-" + crypto.randomUUID(),
            date: effectiveDate,
            action: "Transferred",
            note,
            actor: PROTOTYPE_INSTITUTE.userName,
          },
          ...(existing.history ?? []),
        ],
      };
      setStudents((prev) =>
        prev.map((row) => (row.id === studentId ? updated : row)),
      );
      showToast(`Transferred ${updated.name} to ${toLabel}.`);
      return updated;
    },
    [role, students, batches, classMap, sessionMap, showToast],
  );

  const saveClass = useCallback(
    (draft: ClassDraft, editId?: string): void => {
      if (
        role !== "admin" ||
        !sessionMap.has(draft.session_id) ||
        sessionMap.get(draft.session_id)?.status === "archived" ||
        Object.keys(validateClassDraft(draft, classes, editId)).length
      )
        return;
      const fee = parseRupeesToPaise(draft.monthly_fee_rupees);
      const paise = fee.ok ? fee.value : undefined;
      const today = todayInKolkata();

      if (editId) {
        const c = classes.find((row) => row.id === editId);
        if (!c) return;
        const updated = {
          ...c,
          name: draft.name.trim(),
          description: draft.description.trim() || undefined,
          monthly_fee_paise: paise,
        };
        setClasses((prev) =>
          prev.map((row) => (row.id === editId ? updated : row)),
        );
        showToast(`Updated class “${draft.name.trim()}”.`);
        return;
      }

      const id = "cls-" + crypto.randomUUID();
      const created: ClassProgram = {
        id,
        session_id: draft.session_id,
        name: draft.name.trim(),
        description: draft.description.trim() || undefined,
        monthly_fee_paise: paise,
        status: "active",
        created_at: today,
      };
      setClasses((prev) => [created, ...prev]);

      if (draft.auto_create_batch) {
        const defaultBatch: BatchRecord = {
          id: "batch-" + crypto.randomUUID(),
          class_id: id,
          session_id: draft.session_id,
          name: draft.default_batch_name.trim() || "Main batch",
          is_default: true,
          status: "active",
          created_at: today,
        };
        setBatches((prev) => [...prev, defaultBatch]);
        showToast(
          `Created “${created.name}” with default batch “${defaultBatch.name}”.`,
        );
      } else {
        showToast(`Created class “${created.name}”.`);
      }
      return;
    },
    [role, classes, sessionMap, showToast],
  );

  const archiveClass = useCallback(
    (classId: string) => {
      if (
        role !== "admin" ||
        sessionMap.get(classMap.get(classId)?.session_id ?? "")?.status ===
          "archived"
      )
        return;
      if (
        students.some(
          (st) =>
            st.active &&
            batches.some(
              (batch) => batch.id === st.batch_id && batch.class_id === classId,
            ),
        )
      )
        return;
      const today = todayInKolkata();
      setClasses((prev) =>
        prev.map((c) =>
          c.id === classId
            ? { ...c, status: "archived", archived_at: today }
            : c,
        ),
      );
      setBatches((prev) =>
        prev.map((b) =>
          b.class_id === classId && b.status === "active"
            ? { ...b, status: "archived", archived_at: today }
            : b,
        ),
      );
      const cls = classMap.get(classId);
      showToast(`Archived class “${cls?.name ?? ""}”.`);
    },
    [role, classMap, sessionMap, students, batches, showToast],
  );

  const restoreClass = useCallback(
    (classId: string) => {
      if (
        role !== "admin" ||
        sessionMap.get(classMap.get(classId)?.session_id ?? "")?.status ===
          "archived"
      )
        return;
      setClasses((prev) =>
        prev.map((c) =>
          c.id === classId
            ? { ...c, status: "active", archived_at: undefined }
            : c,
        ),
      );
      setBatches((prev) =>
        prev.map((b) =>
          b.class_id === classId && b.is_default
            ? { ...b, status: "active", archived_at: undefined }
            : b,
        ),
      );
      const cls = classMap.get(classId);
      showToast(`Restored class “${cls?.name ?? ""}”.`);
    },
    [role, classMap, sessionMap, showToast],
  );

  const saveBatch = useCallback(
    (draft: BatchDraft, editId?: string): void => {
      if (
        role !== "admin" ||
        classMap.get(draft.class_id)?.status !== "active" ||
        classMap.get(draft.class_id)?.session_id !== draft.session_id ||
        sessionMap.get(draft.session_id)?.status === "archived" ||
        Object.keys(validateBatchDraft(draft, batches, students, editId)).length
      )
        return;
      const fee = parseRupeesToPaise(draft.monthly_fee_rupees);
      const paise = fee.ok ? fee.value : undefined;
      const capacity = draft.capacity.trim()
        ? Number(draft.capacity.trim())
        : undefined;
      const today = todayInKolkata();

      if (editId) {
        const b = batches.find((row) => row.id === editId);
        if (!b) return;
        const updated = {
          ...b,
          name: draft.name.trim(),
          start_time: draft.start_time || undefined,
          end_time: draft.end_time || undefined,
          days: draft.days.length ? draft.days : undefined,
          capacity,
          monthly_fee_paise: paise,
        };
        setBatches((prev) =>
          prev.map((row) => (row.id === editId ? updated : row)),
        );
        showToast(`Updated batch “${draft.name.trim()}”.`);
        return;
      }

      const existingInClass = batches.filter(
        (b) => b.class_id === draft.class_id,
      );
      const created: BatchRecord = {
        id: "batch-" + crypto.randomUUID(),
        class_id: draft.class_id,
        session_id: draft.session_id,
        name: draft.name.trim(),
        is_default: existingInClass.length === 0,
        start_time: draft.start_time || undefined,
        end_time: draft.end_time || undefined,
        days: draft.days.length ? draft.days : undefined,
        capacity,
        monthly_fee_paise: paise,
        status: "active",
        created_at: today,
      };
      setBatches((prev) => [...prev, created]);
      showToast(`Created batch “${created.name}”.`);
      return;
    },
    [role, classMap, sessionMap, batches, students, showToast],
  );

  const archiveBatch = useCallback(
    (batchId: string) => {
      if (role !== "admin") return;
      if (students.some((st) => st.active && st.batch_id === batchId)) return;
      const today = todayInKolkata();
      const target = batches.find((b) => b.id === batchId);
      if (
        !target ||
        classMap.get(target.class_id)?.status !== "active" ||
        sessionMap.get(target.session_id)?.status === "archived"
      )
        return;
      setBatches((prev) =>
        prev.map((b) =>
          b.id === batchId
            ? { ...b, status: "archived", archived_at: today }
            : b,
        ),
      );
      showToast(`Archived batch “${target?.name ?? ""}”.`);
    },
    [role, batches, students, classMap, sessionMap, showToast],
  );

  const restoreBatch = useCallback(
    (batchId: string) => {
      if (role !== "admin") return;
      const target = batches.find((b) => b.id === batchId);
      if (
        !target ||
        classMap.get(target.class_id)?.status !== "active" ||
        sessionMap.get(target.session_id)?.status === "archived"
      )
        return;
      setBatches((prev) =>
        prev.map((b) =>
          b.id === batchId
            ? { ...b, status: "active", archived_at: undefined }
            : b,
        ),
      );
      showToast(`Restored batch “${target?.name ?? ""}”.`);
    },
    [role, batches, classMap, sessionMap, showToast],
  );

  const value = useMemo<PrototypeStore>(
    () => ({
      role,
      setRole,
      sessions,
      classes,
      batches,
      students,
      batchOptions,
      batchMap,
      classMap,
      sessionMap,
      activeStudentCount,
      planLimit: PROTOTYPE_PLAN.studentLimit,
      saveStudent,
      bulkImportStudents,
      deactivateStudent,
      reactivateStudent,
      transferStudent,
      saveClass,
      archiveClass,
      restoreClass,
      saveBatch,
      archiveBatch,
      restoreBatch,
      toast,
      showToast,
    }),
    [
      role,
      setRole,
      sessions,
      classes,
      batches,
      students,
      batchOptions,
      batchMap,
      classMap,
      sessionMap,
      activeStudentCount,
      saveStudent,
      bulkImportStudents,
      deactivateStudent,
      reactivateStudent,
      transferStudent,
      saveClass,
      archiveClass,
      restoreClass,
      saveBatch,
      archiveBatch,
      restoreBatch,
      toast,
      showToast,
    ],
  );

  return (
    <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
  );
}

export function usePrototypeStore(): PrototypeStore {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error("usePrototypeStore must be used inside PrototypeProvider");
  }
  return ctx;
}
