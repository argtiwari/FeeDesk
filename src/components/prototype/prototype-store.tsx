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

import {
  createPrototypeStudents,
  INITIAL_LAST_STUDENT_NUMBER,
  PROTOTYPE_INSTITUTE,
  PROTOTYPE_PLAN,
} from "@/lib/student-prototype";
import {
  DEFAULT_PROTOTYPE_FEATURES,
  type FeatureEligibility,
} from "@/lib/feature-config";
import {
  DEFAULT_BILLING_SETTINGS,
  DEFAULT_FEE_CATEGORIES,
  DEFAULT_LATE_FEE_POLICY,
  createInitialFeeRules,
  createInitialFeeSeed,
} from "@/lib/fee-prototype";
import {
  addMonthsToYM,
  calculateConcessionPaise,
  canReversePayment,
  deriveStudentAccount,
  formatMonthLabel,
  hasOverlappingConcession,
  isDuplicatePaymentSubmission,
  sortPaymentsNewestFirst,
  validateSplitPayment,
} from "@/lib/fee-math";
import type {
  BillingSettings,
  ConcessionRecord,
  CorrectionRequest,
  FeeCategory,
  FeeCharge,
  FeeRule,
  LateFeePolicy,
  MonthWaiver,
  PaymentAllocation,
  PaymentMethod,
  PaymentRecord,
  PaymentSplit,
  ReceiptSnapshot,
  RefundRecord,
  WaiverReasonCode,
} from "@/lib/fee-types";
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
  // Phase 06A — Fee management, collection, receipts, corrections & feature config
  features: FeatureEligibility;
  setFeatureFlag: (key: keyof FeatureEligibility, enabled: boolean) => void;
  feeCategories: FeeCategory[];
  addFeeCategory: (name: string, frequency: FeeCategory["frequency"]) => void;
  billingSettings: BillingSettings;
  updateBillingSettings: (next: BillingSettings) => void;
  lateFeePolicy: LateFeePolicy;
  updateLateFeePolicy: (next: LateFeePolicy) => void;
  feeRules: FeeRule[];
  saveFeeRule: (
    rule: Omit<FeeRule, "id" | "createdBy" | "createdAt" | "status">,
  ) => boolean;
  updateFeeRule: (
    id: string,
    patch: Partial<Pick<FeeRule, "amountPaise" | "effectiveFrom" | "note">>,
  ) => boolean;
  retireFeeRule: (id: string) => boolean;
  concessions: ConcessionRecord[];
  saveConcession: (
    draft: Omit<ConcessionRecord, "id" | "createdAt" | "status" | "approvedBy">,
  ) => { ok: true } | { ok: false; error: string };
  approveConcession: (id: string) => void;
  waivers: MonthWaiver[];
  applyMonthWaiver: (input: {
    chargeId: string;
    kind: "full" | "partial";
    amountPaise: number;
    reasonCode: WaiverReasonCode;
    reasonNote: string;
  }) => { ok: true } | { ok: false; error: string };
  waiveLateFee: (
    chargeId: string,
    amountPaise: number,
    reason: string,
  ) => boolean;
  charges: FeeCharge[];
  addCustomCharge: (input: {
    studentId: string;
    categoryId: string;
    periodMonth: string;
    description: string;
    dueDate: string;
    amountPaise: number;
    isFuture?: boolean;
  }) => FeeCharge | null;
  ensureFutureMonthCharge: (
    studentId: string,
    periodMonth: string,
  ) => FeeCharge | null;
  payments: PaymentRecord[];
  collectPayment: (input: {
    studentId: string;
    splits: PaymentSplit[];
    allocations: PaymentAllocation[];
    creditUsedPaise: number;
    creditAddedPaise: number;
    advanceDiscountPaise: number;
    note?: string;
    idempotencyKey: string;
    replacesPaymentId?: string;
  }) => { ok: true; payment: PaymentRecord } | { ok: false; error: string };
  refunds: RefundRecord[];
  issueRefund: (input: {
    studentId: string;
    amountPaise: number;
    method: PaymentMethod;
    reference?: string;
    reason: string;
  }) => { ok: true; refund: RefundRecord } | { ok: false; error: string };
  correctionRequests: CorrectionRequest[];
  requestCorrection: (paymentId: string, reason: string) => boolean;
  reversePayment: (
    paymentId: string,
    reason: string,
    requestId?: string,
  ) => { ok: true } | { ok: false; error: string };
  rejectCorrectionRequest: (requestId: string, note: string) => boolean;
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
  const [features, setFeatures] = useState<FeatureEligibility>(
    DEFAULT_PROTOTYPE_FEATURES,
  );
  const [feeCategories, setFeeCategories] = useState<FeeCategory[]>(
    DEFAULT_FEE_CATEGORIES,
  );
  const [billingSettings, setBillingSettings] = useState<BillingSettings>(
    DEFAULT_BILLING_SETTINGS,
  );
  const [lateFeePolicy, setLateFeePolicy] = useState<LateFeePolicy>(
    DEFAULT_LATE_FEE_POLICY,
  );
  const [feeRules, setFeeRules] = useState<FeeRule[]>(() =>
    createInitialFeeRules(createPrototypeClasses(), createPrototypeBatches()),
  );
  const initialFeeSeed = useMemo(
    () =>
      createInitialFeeSeed(
        createPrototypeStudents(),
        createPrototypeClasses(),
        createPrototypeBatches(),
        todayInKolkata(),
      ),
    [],
  );
  const [charges, setCharges] = useState<FeeCharge[]>(initialFeeSeed.charges);
  const [payments, setPayments] = useState<PaymentRecord[]>(
    initialFeeSeed.payments,
  );
  const [refunds, setRefunds] = useState<RefundRecord[]>(
    initialFeeSeed.refunds,
  );
  const [concessions, setConcessions] = useState<ConcessionRecord[]>(
    initialFeeSeed.concessions,
  );
  const [waivers, setWaivers] = useState<MonthWaiver[]>(initialFeeSeed.waivers);
  const [correctionRequests, setCorrectionRequests] = useState<
    CorrectionRequest[]
  >(initialFeeSeed.correctionRequests);
  const [lastReceiptNo, setLastReceiptNo] = useState(
    initialFeeSeed.lastReceiptNumber,
  );
  const [lastRefundNo, setLastRefundNo] = useState(
    initialFeeSeed.lastRefundNumber,
  );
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
    const counts = new Map<string, number>();
    for (const batch of batches) {
      const key = batch.name.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return batches.map((b) => {
      const cls = classMap.get(b.class_id);
      const sess = sessionMap.get(b.session_id);
      return {
        id: b.id,
        className: cls?.name ?? "Unassigned",
        name: b.name,
        sessionName: sess?.name ?? "—",
        label:
          counts.get(b.name.toLowerCase()) !== 1
            ? formatBatchTransferLabel(cls, b, sess)
            : b.name,
      };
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

  // --- Phase 06A Fee Management actions ---
  const setFeatureFlag = useCallback(
    (key: keyof FeatureEligibility, enabled: boolean) => {
      if (role !== "admin") return;
      setFeatures((prev) => ({ ...prev, [key]: enabled }));
      showToast(`Updated feature toggle: ${key} (${enabled ? "on" : "off"}).`);
    },
    [role, showToast],
  );

  const addFeeCategory = useCallback(
    (name: string, frequency: FeeCategory["frequency"]) => {
      if (role !== "admin") return;
      const clean = name.trim();
      if (clean.length < 2) return;
      const id =
        clean
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_|_$/g, "") || "custom_" + crypto.randomUUID().slice(0, 6);
      if (feeCategories.some((c) => c.id === id)) {
        showToast(`Category “${clean}” already exists.`);
        return;
      }
      setFeeCategories((prev) => [
        ...prev,
        { id, name: clean, frequency, isCustom: true },
      ]);
      showToast(`Added fee category “${clean}”.`);
    },
    [role, feeCategories, showToast],
  );

  const updateBillingSettings = useCallback(
    (next: BillingSettings) => {
      if (role !== "admin") return;
      setBillingSettings(next);
      showToast("Updated billing settings preview.");
    },
    [role, showToast],
  );

  const updateLateFeePolicy = useCallback(
    (next: LateFeePolicy) => {
      if (role !== "admin") return;
      setLateFeePolicy(next);
      showToast(
        next.enabled
          ? "Late fee policy enabled (live preview recalculated)."
          : "Late fee policy turned off.",
      );
    },
    [role, showToast],
  );

  const saveFeeRule = useCallback(
    (
      rule: Omit<FeeRule, "id" | "createdBy" | "createdAt" | "status">,
    ): boolean => {
      if (role !== "admin" || rule.amountPaise < 0 || !rule.targetId)
        return false;
      const created: FeeRule = {
        ...rule,
        id: "rule-" + crypto.randomUUID(),
        status: "active",
        createdBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: new Date().toISOString(),
      };
      setFeeRules((prev) => [created, ...prev]);
      showToast(
        "Saved effective-dated fee revision (historical charges preserved).",
      );
      return true;
    },
    [role, showToast],
  );

  const updateFeeRule = useCallback(
    (
      id: string,
      patch: Partial<Pick<FeeRule, "amountPaise" | "effectiveFrom" | "note">>,
    ): boolean => {
      if (role !== "admin") return false;
      if (patch.amountPaise !== undefined && patch.amountPaise < 0)
        return false;
      setFeeRules((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                amountPaise: patch.amountPaise ?? r.amountPaise,
                effectiveFrom: patch.effectiveFrom ?? r.effectiveFrom,
                note:
                  patch.note !== undefined
                    ? patch.note.trim() || undefined
                    : r.note,
              }
            : r,
        ),
      );
      showToast(
        "Updated fee rule prospectively (historical charges preserved).",
      );
      return true;
    },
    [role, showToast],
  );

  const retireFeeRule = useCallback(
    (id: string): boolean => {
      if (role !== "admin") return false;
      const today = todayInKolkata();
      setFeeRules((prev) =>
        prev.map((r) =>
          r.id === id ? { ...r, status: "retired", retiredOn: today } : r,
        ),
      );
      showToast("Retired fee rule prospectively (existing charges untouched).");
      return true;
    },
    [role, showToast],
  );

  const saveConcession = useCallback(
    (
      draft: Omit<
        ConcessionRecord,
        "id" | "createdAt" | "status" | "approvedBy"
      >,
    ): { ok: true } | { ok: false; error: string } => {
      if (role !== "admin") {
        return {
          ok: false,
          error: "Only Institute Admin can approve discounts or scholarships.",
        };
      }
      if (!draft.reason.trim()) {
        return {
          ok: false,
          error: "Provide a mandatory reason for this adjustment.",
        };
      }
      const clash = hasOverlappingConcession(concessions, draft);
      if (clash) {
        return {
          ok: false,
          error: `Overlaps with existing concession “${clash.label}” (${clash.effectiveFrom}${clash.expiresOn ? " to " + clash.expiresOn : " onwards"}).`,
        };
      }
      const rec: ConcessionRecord = {
        ...draft,
        id: "con-" + crypto.randomUUID(),
        status: "active",
        approvedBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: new Date().toISOString(),
      };
      setConcessions((prev) => [rec, ...prev]);
      // Apply prospectively to current & future unpaid charges with no existing discount
      const today = todayInKolkata();
      setCharges((prev) =>
        prev.map((c) => {
          if (c.studentId !== draft.studentId) return c;
          if (draft.categoryId !== "all" && c.categoryId !== draft.categoryId)
            return c;
          if (
            c.dueDate < draft.effectiveFrom ||
            c.dueDate < today.slice(0, 7) + "-01"
          )
            return c;
          if (draft.expiresOn && c.dueDate > draft.expiresOn) return c;
          if (c.discountPaise > 0) return c;
          const disc = calculateConcessionPaise(
            Math.max(0, c.originalPaise - c.waiverPaise),
            draft,
          );
          return disc > 0
            ? { ...c, discountPaise: disc, discountNote: draft.label }
            : c;
        }),
      );
      showToast(`Applied “${rec.label}”.`);
      return { ok: true };
    },
    [role, concessions, showToast],
  );

  const approveConcession = useCallback(
    (id: string) => {
      if (role !== "admin") return;
      const target = concessions.find((c) => c.id === id);
      if (!target || target.status !== "pending_approval") return;
      setConcessions((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                status: "active",
                approvedBy: PROTOTYPE_INSTITUTE.userName,
              }
            : c,
        ),
      );
      setCharges((prev) =>
        prev.map((c) => {
          if (c.studentId !== target.studentId) return c;
          if (target.categoryId !== "all" && c.categoryId !== target.categoryId)
            return c;
          if (c.dueDate < target.effectiveFrom) return c;
          if (c.discountPaise > 0) return c;
          const disc = calculateConcessionPaise(
            Math.max(0, c.originalPaise - c.waiverPaise),
            target,
          );
          return disc > 0
            ? { ...c, discountPaise: disc, discountNote: target.label }
            : c;
        }),
      );
      showToast(`Approved “${target.label}”.`);
    },
    [role, concessions, showToast],
  );

  const applyMonthWaiver = useCallback(
    (input: {
      chargeId: string;
      kind: "full" | "partial";
      amountPaise: number;
      reasonCode: WaiverReasonCode;
      reasonNote: string;
    }): { ok: true } | { ok: false; error: string } => {
      if (role !== "admin") {
        return {
          ok: false,
          error: "Only Institute Admin can approve fee waivers.",
        };
      }
      if (!input.reasonNote.trim()) {
        return { ok: false, error: "Mandatory waiver reason is required." };
      }
      const chg = charges.find((c) => c.id === input.chargeId);
      if (!chg) return { ok: false, error: "Fee line not found." };
      const availableToWaive = Math.max(
        0,
        chg.originalPaise - chg.discountPaise - chg.waiverPaise,
      );
      const amt =
        input.kind === "full"
          ? availableToWaive
          : Math.trunc(input.amountPaise);
      if (amt <= 0 || amt > availableToWaive) {
        return {
          ok: false,
          error:
            "Waiver amount must be positive and not exceed remaining charge.",
        };
      }
      const rec: MonthWaiver = {
        id: "wav-" + crypto.randomUUID(),
        chargeId: chg.id,
        studentId: chg.studentId,
        periodMonth: chg.periodMonth,
        kind: amt === availableToWaive ? "full" : "partial",
        amountPaise: amt,
        reasonCode: input.reasonCode,
        reasonNote: input.reasonNote.trim(),
        approvedBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: new Date().toISOString(),
      };
      setWaivers((prev) => [rec, ...prev]);
      setCharges((prev) =>
        prev.map((c) =>
          c.id === chg.id
            ? {
                ...c,
                waiverPaise: c.waiverPaise + amt,
                waiverNote: input.reasonNote.trim(),
              }
            : c,
        ),
      );
      showToast(
        `Applied ${rec.kind} waiver for ${formatMonthLabel(chg.periodMonth)}.`,
      );
      return { ok: true };
    },
    [role, charges, showToast],
  );

  const waiveLateFee = useCallback(
    (chargeId: string, amountPaise: number, reason: string): boolean => {
      if (role !== "admin" || !reason.trim() || amountPaise <= 0) return false;
      setCharges((prev) =>
        prev.map((c) =>
          c.id === chargeId
            ? {
                ...c,
                lateFeeWaivedPaise:
                  c.lateFeeWaivedPaise + Math.trunc(amountPaise),
              }
            : c,
        ),
      );
      showToast(`Waived late fee — ${reason.trim()}.`);
      return true;
    },
    [role, showToast],
  );

  const addCustomCharge = useCallback(
    (input: {
      studentId: string;
      categoryId: string;
      periodMonth: string;
      description: string;
      dueDate: string;
      amountPaise: number;
      isFuture?: boolean;
    }): FeeCharge | null => {
      if (input.amountPaise <= 0) return null;
      const cat = feeCategories.find((c) => c.id === input.categoryId);
      const chg: FeeCharge = {
        id: "chg-" + crypto.randomUUID(),
        studentId: input.studentId,
        categoryId: input.categoryId,
        categoryLabel: cat?.name ?? "Custom fee",
        periodMonth: input.periodMonth,
        description:
          input.description.trim() || cat?.name || "Additional charge",
        dueDate: input.dueDate,
        originalPaise: Math.trunc(input.amountPaise),
        discountPaise: 0,
        waiverPaise: 0,
        lateFeeWaivedPaise: 0,
        isFuture: input.isFuture,
      };
      setCharges((prev) => [...prev, chg]);
      showToast(`Added charge “${chg.description}”.`);
      return chg;
    },
    [feeCategories, showToast],
  );

  const ensureFutureMonthCharge = useCallback(
    (studentId: string, periodMonth: string): FeeCharge | null => {
      const existing = charges.find(
        (c) =>
          c.studentId === studentId &&
          c.categoryId === "tuition" &&
          c.periodMonth === periodMonth,
      );
      if (existing) return existing;
      const s = students.find((x) => x.id === studentId);
      if (!s) return null;
      const batch = batches.find((b) => b.id === s.batch_id);
      const cls = batch ? classMap.get(batch.class_id) : undefined;
      const studentRule = feeRules.find(
        (r) =>
          r.status === "active" &&
          r.scope === "student" &&
          r.targetId === s.id &&
          r.categoryId === "tuition",
      );
      const amountPaise =
        studentRule?.amountPaise ??
        batch?.monthly_fee_paise ??
        cls?.monthly_fee_paise ??
        300000;
      const todayYM = todayInKolkata().slice(0, 7);
      const created: FeeCharge = {
        id: `chg-${studentId}-${periodMonth}`,
        studentId,
        categoryId: "tuition",
        categoryLabel: "Monthly tuition",
        periodMonth,
        description: `${formatMonthLabel(periodMonth)} Monthly tuition`,
        dueDate: `${periodMonth}-${String(Math.min(28, Math.max(1, lateFeePolicy.dueDay))).padStart(2, "0")}`,
        originalPaise: amountPaise,
        discountPaise: 0,
        waiverPaise: 0,
        lateFeeWaivedPaise: 0,
        isFuture: periodMonth > todayYM,
      };
      // Ensure month ordering is clean
      const nextYM = addMonthsToYM(todayYM, 1);
      if (periodMonth >= nextYM) created.isFuture = true;
      setCharges((prev) => [...prev, created]);
      return created;
    },
    [charges, students, batches, classMap, feeRules, lateFeePolicy.dueDay],
  );

  const collectPayment = useCallback(
    (input: {
      studentId: string;
      splits: PaymentSplit[];
      allocations: PaymentAllocation[];
      creditUsedPaise: number;
      creditAddedPaise: number;
      advanceDiscountPaise: number;
      note?: string;
      idempotencyKey: string;
      replacesPaymentId?: string;
    }): { ok: true; payment: PaymentRecord } | { ok: false; error: string } => {
      if (isDuplicatePaymentSubmission(payments, input.idempotencyKey)) {
        return {
          ok: false,
          error:
            "Duplicate submission detected — this payment was already recorded.",
        };
      }
      const student = students.find((s) => s.id === input.studentId);
      if (!student) return { ok: false, error: "Student not found." };

      const splitCheck = validateSplitPayment(input.splits);
      const totalFresh = input.splits.length
        ? splitCheck.ok
          ? splitCheck.totalPaise
          : -1
        : 0;
      if (totalFresh < 0) {
        return {
          ok: false,
          error: splitCheck.ok ? "Invalid payment split." : splitCheck.error,
        };
      }
      if (totalFresh === 0 && input.creditUsedPaise === 0) {
        return {
          ok: false,
          error: "Enter a payment amount or apply available credit.",
        };
      }

      const today = todayInKolkata();
      const before = deriveStudentAccount(
        student.id,
        charges,
        payments,
        refunds,
        today,
        lateFeePolicy,
      );
      if (input.creditUsedPaise > before.creditBalancePaise) {
        return {
          ok: false,
          error: "Credit applied exceeds student's available credit balance.",
        };
      }

      const seq = lastReceiptNo + 1;
      const receiptNo = `RCP-2026-${String(seq).padStart(4, "0")}`;
      const batch = batches.find((b) => b.id === student.batch_id);
      const cls = batch ? classMap.get(batch.class_id) : undefined;
      const allocIds = new Set(input.allocations.map((a) => a.chargeId));
      const touchedCharges = before.charges.filter((c) => allocIds.has(c.id));
      const allocatedCurrent = input.allocations
        .filter((a) => !a.isFuture)
        .reduce((s, a) => s + a.amountPaise, 0);
      const allocatedFuture = input.allocations
        .filter((a) => a.isFuture)
        .reduce((s, a) => s + a.amountPaise, 0);
      const currentOutstandingBeforePaise =
        before.previousDuesPaise + before.currentFeesPaise;
      const upcomingChargesBeforePaise = before.futureChargesPaise;
      const previouslyPaidOnSelectedPaise = touchedCharges.reduce(
        (s, c) => s + c.paidPaise,
        0,
      );
      const origSelected = touchedCharges.reduce(
        (s, c) => s + c.originalPaise,
        0,
      );
      const discSelected =
        touchedCharges.reduce((s, c) => s + c.discountPaise, 0) +
        input.advanceDiscountPaise;
      const waivSelected = touchedCharges.reduce(
        (s, c) => s + c.waiverPaise,
        0,
      );
      const lateSelected = touchedCharges.reduce(
        (s, c) => s + c.lateFeeNetPaise,
        0,
      );
      const netPayableBeforePaise = Math.max(
        0,
        origSelected -
          discSelected -
          waivSelected +
          lateSelected -
          previouslyPaidOnSelectedPaise,
      );
      const currentOutstandingAfterPaise = Math.max(
        0,
        currentOutstandingBeforePaise - allocatedCurrent,
      );
      const futureChargesAfterPaise = Math.max(
        0,
        upcomingChargesBeforePaise -
          allocatedFuture -
          input.advanceDiscountPaise,
      );
      const creditBalanceAfterPaise = Math.max(
        0,
        before.creditBalancePaise -
          input.creditUsedPaise +
          input.creditAddedPaise,
      );

      // Persist advance payment discount onto the first future charge touched so ledger/statement match!
      let nextCharges = charges;
      if (input.advanceDiscountPaise > 0) {
        let remAdv = input.advanceDiscountPaise;
        nextCharges = charges.map((c) => {
          if (remAdv <= 0 || !allocIds.has(c.id)) return c;
          const dc = touchedCharges.find((x) => x.id === c.id);
          if (!dc || !dc.isFuture) return c;
          const headroom = Math.max(
            0,
            c.originalPaise - c.discountPaise - c.waiverPaise,
          );
          const take = Math.min(remAdv, headroom);
          if (take <= 0) return c;
          remAdv -= take;
          return {
            ...c,
            discountPaise: c.discountPaise + take,
            discountNote: c.discountNote
              ? `${c.discountNote}; Advance discount`
              : "Advance payment discount",
          };
        });
      }

      const snapshot: ReceiptSnapshot = {
        instituteName: PROTOTYPE_INSTITUTE.name,
        instituteAddress: PROTOTYPE_INSTITUTE.address,
        institutePhone: PROTOTYPE_INSTITUTE.phone,
        instituteEmail: PROTOTYPE_INSTITUTE.email,
        instituteLogo: PROTOTYPE_INSTITUTE.logo,
        studentName: student.name,
        studentCode: student.student_id,
        guardianName: student.guardian_name,
        className: cls?.name ?? "General",
        batchName: batch?.name ?? "Main batch",
        previousDuesBeforePaise: before.previousDuesPaise,
        currentOutstandingBeforePaise,
        upcomingChargesBeforePaise,
        previouslyPaidOnSelectedPaise,
        originalChargesPaise: origSelected,
        discountsPaise: discSelected,
        waiversPaise: waivSelected,
        waiverPublicLabel: waivSelected > 0 ? "Approved fee waiver" : undefined,
        lateFeesPaise: lateSelected,
        netPayableBeforePaise,
        creditUsedPaise: input.creditUsedPaise,
        creditAddedPaise: input.creditAddedPaise,
        advanceDiscountPaise: input.advanceDiscountPaise,
        currentOutstandingAfterPaise,
        futureChargesAfterPaise,
        creditBalanceAfterPaise,
        balanceAfterPaise: Math.max(
          0,
          currentOutstandingAfterPaise +
            futureChargesAfterPaise -
            creditBalanceAfterPaise,
        ),
        showPoweredBy: true,
      };

      const payment: PaymentRecord = {
        id: "pay-" + crypto.randomUUID(),
        receiptNo,
        studentId: student.id,
        paidOn: today,
        paidAtIso: new Date().toISOString(),
        totalReceivedPaise: totalFresh,
        creditUsedPaise: input.creditUsedPaise,
        creditAddedPaise: input.creditAddedPaise,
        advanceDiscountPaise: input.advanceDiscountPaise,
        allocations: input.allocations,
        splits: input.splits,
        note: input.note?.trim() || undefined,
        collectedBy:
          role === "admin" ? PROTOTYPE_INSTITUTE.userName : "Accountant",
        status: "completed",
        idempotencyKey: input.idempotencyKey,
        replacesPaymentId: input.replacesPaymentId,
        snapshot,
      };

      if (nextCharges !== charges) {
        setCharges(nextCharges);
      }
      setPayments((prev) => {
        const next = [payment, ...prev].map((p) =>
          input.replacesPaymentId && p.id === input.replacesPaymentId
            ? { ...p, replacedByPaymentId: payment.id }
            : p,
        );
        return sortPaymentsNewestFirst(next);
      });
      setLastReceiptNo(seq);
      showToast(`Collected payment — receipt ${receiptNo}.`);
      return { ok: true, payment };
    },
    [
      payments,
      students,
      charges,
      refunds,
      lateFeePolicy,
      lastReceiptNo,
      batches,
      classMap,
      role,
      showToast,
    ],
  );

  const issueRefund = useCallback(
    (input: {
      studentId: string;
      amountPaise: number;
      method: PaymentMethod;
      reference?: string;
      reason: string;
    }): { ok: true; refund: RefundRecord } | { ok: false; error: string } => {
      if (role !== "admin") {
        return { ok: false, error: "Only Institute Admin can issue refunds." };
      }
      if (!input.reason.trim()) {
        return { ok: false, error: "Mandatory refund reason is required." };
      }
      const acct = deriveStudentAccount(
        input.studentId,
        charges,
        payments,
        refunds,
        todayInKolkata(),
        lateFeePolicy,
      );
      if (
        input.amountPaise <= 0 ||
        input.amountPaise > acct.creditBalancePaise
      ) {
        return {
          ok: false,
          error: "Refund cannot exceed available refundable credit.",
        };
      }
      const seq = lastRefundNo + 1;
      const refund: RefundRecord = {
        id: "rfd-" + crypto.randomUUID(),
        refundNo: `RFD-2026-${String(seq).padStart(4, "0")}`,
        studentId: input.studentId,
        refundedOn: todayInKolkata(),
        amountPaise: Math.trunc(input.amountPaise),
        method: input.method,
        reference: input.reference?.trim() || undefined,
        reason: input.reason.trim(),
        approvedBy: PROTOTYPE_INSTITUTE.userName,
        createdAt: new Date().toISOString(),
      };
      setRefunds((prev) => [refund, ...prev]);
      setLastRefundNo(seq);
      showToast(`Issued refund ${refund.refundNo}.`);
      return { ok: true, refund };
    },
    [role, charges, payments, refunds, lateFeePolicy, lastRefundNo, showToast],
  );

  const requestCorrection = useCallback(
    (paymentId: string, reason: string): boolean => {
      if (!reason.trim()) return false;
      const p = payments.find((x) => x.id === paymentId);
      if (!p || p.status !== "completed") return false;
      const req: CorrectionRequest = {
        id: "corr-" + crypto.randomUUID(),
        paymentId: p.id,
        receiptNo: p.receiptNo,
        studentId: p.studentId,
        requestedBy:
          role === "admin" ? PROTOTYPE_INSTITUTE.userName : "Accountant",
        requestedAt: new Date().toISOString(),
        reason: reason.trim(),
        status: "pending",
      };
      setCorrectionRequests((prev) => [req, ...prev]);
      showToast(`Correction request submitted for ${p.receiptNo}.`);
      return true;
    },
    [payments, role, showToast],
  );

  const reversePayment = useCallback(
    (
      paymentId: string,
      reason: string,
      requestId?: string,
    ): { ok: true } | { ok: false; error: string } => {
      if (role !== "admin") {
        return {
          ok: false,
          error: "Only Institute Admin can reverse payments.",
        };
      }
      if (!reason.trim()) {
        return { ok: false, error: "Mandatory reversal reason is required." };
      }
      const target = payments.find((p) => p.id === paymentId);
      if (!target || target.status !== "completed") {
        return { ok: false, error: "Receipt is not eligible for reversal." };
      }
      const guard = canReversePayment(target, payments, refunds);
      if (!guard.ok) {
        showToast(guard.error);
        return guard;
      }
      const nowIso = new Date().toISOString();
      setPayments((prev) =>
        prev.map((p) =>
          p.id === paymentId
            ? {
                ...p,
                status: "cancelled",
                reversalReason: reason.trim(),
                reversedBy: PROTOTYPE_INSTITUTE.userName,
                reversedAt: nowIso,
              }
            : p,
        ),
      );
      if (requestId) {
        setCorrectionRequests((prev) =>
          prev.map((r) =>
            r.id === requestId
              ? {
                  ...r,
                  status: "approved_reversed",
                  resolvedBy: PROTOTYPE_INSTITUTE.userName,
                  resolvedAt: nowIso,
                  resolutionNote: reason.trim(),
                }
              : r,
          ),
        );
      }
      showToast(`Reversed receipt ${target.receiptNo} (marked Cancelled).`);
      return { ok: true };
    },
    [role, payments, refunds, showToast],
  );

  const rejectCorrectionRequest = useCallback(
    (requestId: string, note: string): boolean => {
      if (role !== "admin") return false;
      setCorrectionRequests((prev) =>
        prev.map((r) =>
          r.id === requestId
            ? {
                ...r,
                status: "rejected",
                resolvedBy: PROTOTYPE_INSTITUTE.userName,
                resolvedAt: new Date().toISOString(),
                resolutionNote: note.trim() || "Rejected by admin",
              }
            : r,
        ),
      );
      showToast("Correction request rejected.");
      return true;
    },
    [role, showToast],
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
      features,
      setFeatureFlag,
      feeCategories,
      addFeeCategory,
      billingSettings,
      updateBillingSettings,
      lateFeePolicy,
      updateLateFeePolicy,
      feeRules,
      saveFeeRule,
      updateFeeRule,
      retireFeeRule,
      concessions,
      saveConcession,
      approveConcession,
      waivers,
      applyMonthWaiver,
      waiveLateFee,
      charges,
      addCustomCharge,
      ensureFutureMonthCharge,
      payments,
      collectPayment,
      refunds,
      issueRefund,
      correctionRequests,
      requestCorrection,
      reversePayment,
      rejectCorrectionRequest,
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
      features,
      setFeatureFlag,
      feeCategories,
      addFeeCategory,
      billingSettings,
      updateBillingSettings,
      lateFeePolicy,
      updateLateFeePolicy,
      feeRules,
      saveFeeRule,
      updateFeeRule,
      retireFeeRule,
      concessions,
      saveConcession,
      approveConcession,
      waivers,
      applyMonthWaiver,
      waiveLateFee,
      charges,
      addCustomCharge,
      ensureFutureMonthCharge,
      payments,
      collectPayment,
      refunds,
      issueRefund,
      correctionRequests,
      requestCorrection,
      reversePayment,
      rejectCorrectionRequest,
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
