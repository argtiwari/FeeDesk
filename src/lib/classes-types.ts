import {
  isValidCalendarDate,
  todayInKolkata,
  type StudentRecord,
} from "./student-types";

export const WEEKDAYS = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type SessionStatus = "active" | "upcoming" | "archived";
export type SessionKind = "dated" | "ongoing";
export type EntityStatus = "active" | "archived";

export type AcademicSession = {
  id: string;
  name: string;
  kind: SessionKind;
  starts_on?: string; // YYYY-MM-DD (optional for ongoing academies)
  ends_on?: string; // YYYY-MM-DD
  status: SessionStatus;
};

export type ClassProgram = {
  id: string;
  session_id: string;
  name: string;
  description?: string;
  monthly_fee_paise?: number; // Integer paise only — simulated preview, never billed.
  status: EntityStatus;
  created_at: string;
  archived_at?: string;
};

export type BatchRecord = {
  id: string;
  class_id: string;
  session_id: string;
  name: string;
  is_default: boolean;
  start_time?: string; // HH:MM (24h)
  end_time?: string; // HH:MM (24h)
  days?: Weekday[];
  capacity?: number; // Optional positive integer
  monthly_fee_paise?: number; // Optional override, integer paise only.
  status: EntityStatus;
  created_at: string;
  archived_at?: string;
};

export type ClassDraft = {
  name: string;
  description: string;
  session_id: string;
  monthly_fee_rupees: string; // Parsed strictly to integer paise
  auto_create_batch: boolean;
  default_batch_name: string;
};

export type BatchDraft = {
  class_id: string;
  session_id: string;
  name: string;
  start_time: string;
  end_time: string;
  days: Weekday[];
  capacity: string;
  monthly_fee_rupees: string;
};

export const TRANSFER_REASONS = [
  "Preferred time / schedule change",
  "Age group or level progression",
  "Coach / instructor request",
  "Sibling timing alignment",
  "Other",
] as const;

const indianInt = new Intl.NumberFormat("en-IN");

// Pure integer-paise formatting (no floating-point math).
export function formatPaiseINR(paise: number): string {
  const safe = Math.trunc(paise);
  const sign = safe < 0 ? "−" : "";
  const abs = BigInt(Math.abs(safe));
  const rupees = abs / 100n;
  const rem = Number(abs % 100n);
  return `${sign}₹${indianInt.format(rupees)}${rem ? "." + String(rem).padStart(2, "0") : ""}`;
}

// Parses user rupee input (up to 2 decimals) strictly into integer paise without float math.
export function parseRupeesToPaise(
  raw: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/[₹,\s]/g, "");
  if (!trimmed) return { ok: true, value: undefined };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return {
      ok: false,
      error: "Enter a valid amount (digits with up to 2 decimal places).",
    };
  }
  const [whole, frac = ""] = trimmed.split(".");
  const paise = Number(whole + frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise < 0) {
    return { ok: false, error: "Amount is too large." };
  }
  return { ok: true, value: paise };
}

export function paiseToRupeesInput(paise?: number): string {
  if (paise === undefined) return "";
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac ? `${whole}.${String(frac).padStart(2, "0")}` : String(whole);
}

export function formatTime12h(hhmm?: string): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatBatchSchedule(
  batch: Pick<BatchRecord, "days" | "start_time" | "end_time">,
): string {
  const parts: string[] = [];
  if (batch.days?.length) {
    parts.push(batch.days.length === 7 ? "Daily" : batch.days.join(", "));
  }
  if (batch.start_time && batch.end_time) {
    parts.push(
      `${formatTime12h(batch.start_time)} – ${formatTime12h(batch.end_time)}`,
    );
  } else if (batch.start_time) {
    parts.push(`From ${formatTime12h(batch.start_time)}`);
  }
  return parts.join(" · ") || "Flexible schedule";
}

export function getBatchOccupancy(
  batch: Pick<BatchRecord, "id" | "capacity">,
  students: Pick<StudentRecord, "batch_id" | "active">[],
) {
  const activeCount = students.filter(
    (s) => s.active && s.batch_id === batch.id,
  ).length;
  const inactiveCount = students.filter(
    (s) => !s.active && s.batch_id === batch.id,
  ).length;
  const capacity = batch.capacity;
  const seatsLeft =
    capacity !== undefined ? Math.max(0, capacity - activeCount) : null;
  const isFull = capacity !== undefined && activeCount >= capacity;
  const pct =
    capacity !== undefined && capacity > 0
      ? Math.min(100, Math.round((activeCount / capacity) * 100))
      : null;
  return { activeCount, inactiveCount, capacity, seatsLeft, isFull, pct };
}

export function getEffectiveBatchFee(
  batch: BatchRecord,
  cls?: ClassProgram,
): number | undefined {
  return batch.monthly_fee_paise ?? cls?.monthly_fee_paise;
}

export function getBatchFeeSource(
  batch: BatchRecord,
  cls?: ClassProgram,
): "override" | "default" | "none" {
  if (batch.monthly_fee_paise !== undefined) return "override";
  if (cls?.monthly_fee_paise !== undefined) return "default";
  return "none";
}

const shortDateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

// Formats YYYY-MM-DD as "1 Apr 2026" without local timezone drift.
export function formatReadableDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso ?? "";
  const [y, m, d] = iso.split("-").map(Number);
  return shortDateFmt.format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatSessionRange(
  session?: Pick<AcademicSession, "kind" | "starts_on" | "ends_on">,
): string {
  if (!session) return "";
  if (session.kind === "ongoing") {
    return "Year-round rolling enrollment";
  }
  if (session.starts_on && session.ends_on) {
    return `${formatReadableDate(session.starts_on)} – ${formatReadableDate(session.ends_on)}`;
  }
  return "";
}

export function formatBatchTransferLabel(
  cls: Pick<ClassProgram, "name"> | undefined,
  batch: Pick<BatchRecord, "name"> | undefined,
  session?: Pick<AcademicSession, "name"> | undefined,
): string {
  const path = [cls?.name, batch?.name].filter(Boolean).join(" → ");
  if (!path) return "batch";
  return session?.name ? `${path} (${session.name})` : path;
}

export type CapacityCheckResult =
  | { ok: true }
  | { ok: false; code: "plan" | "archived" | "batch"; reason: string };

// Single source of truth for admissions, CSV imports, and reactivations.
export function checkAdmissionCapacity(
  batch: BatchRecord | undefined,
  parentClass: ClassProgram | undefined,
  parentSession: AcademicSession | undefined,
  students: Pick<StudentRecord, "batch_id" | "active">[],
  activeCount: number,
  planLimit: number,
): CapacityCheckResult {
  if (activeCount >= planLimit) {
    return {
      ok: false,
      code: "plan",
      reason: `Institute plan limit reached (${activeCount}/${planLimit} active students).`,
    };
  }
  if (
    !batch ||
    !parentClass ||
    !parentSession ||
    batch.class_id !== parentClass.id ||
    batch.session_id !== parentSession.id ||
    parentClass.session_id !== parentSession.id
  ) {
    return {
      ok: false,
      code: "archived",
      reason: "Select a valid active batch.",
    };
  }
  if (parentSession?.status === "archived") {
    return {
      ok: false,
      code: "archived",
      reason: `Session “${parentSession.name}” is archived and closed for enrollment.`,
    };
  }
  if (parentClass?.status === "archived") {
    return {
      ok: false,
      code: "archived",
      reason: `Class “${parentClass.name}” is archived and closed for enrollment.`,
    };
  }
  if (batch.status !== "active") {
    return {
      ok: false,
      code: "archived",
      reason: `Batch “${batch.name}” is archived and closed for enrollment.`,
    };
  }
  const occ = getBatchOccupancy(batch, students);
  if (occ.isFull) {
    return {
      ok: false,
      code: "batch",
      reason: `Batch “${batch.name}” is full (${occ.activeCount}/${occ.capacity} seats used).`,
    };
  }
  return { ok: true };
}

export type BatchOverflowIssue = {
  batchId: string;
  batchLabel: string;
  current: number;
  adding: number;
  capacity: number;
  overflow: number;
};

export function checkBulkBatchCapacity(
  incomingBatchIds: string[],
  batches: BatchRecord[],
  classes: ClassProgram[],
  students: Pick<StudentRecord, "batch_id" | "active">[],
  activeCount: number,
  planLimit: number,
): {
  exceedsPlanLimit: boolean;
  planOverflow: number;
  batchOverflows: BatchOverflowIssue[];
} {
  const counts = new Map<string, number>();
  for (const id of incomingBatchIds) {
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const batchOverflows: BatchOverflowIssue[] = [];

  for (const [batchId, adding] of counts) {
    const batch = batchMap.get(batchId);
    if (!batch || batch.capacity === undefined) continue;
    const occ = getBatchOccupancy(batch, students);
    if (occ.activeCount + adding > batch.capacity) {
      const cls = classMap.get(batch.class_id);
      batchOverflows.push({
        batchId,
        batchLabel: cls ? `${cls.name} → ${batch.name}` : batch.name,
        current: occ.activeCount,
        adding,
        capacity: batch.capacity,
        overflow: occ.activeCount + adding - batch.capacity,
      });
    }
  }

  const planOverflow = Math.max(
    0,
    activeCount + incomingBatchIds.length - planLimit,
  );
  return {
    exceedsPlanLimit: planOverflow > 0,
    planOverflow,
    batchOverflows,
  };
}

export function validateClassDraft(
  draft: ClassDraft,
  existing: ClassProgram[],
  excludeId?: string,
): Partial<Record<keyof ClassDraft, string>> {
  const errors: Partial<Record<keyof ClassDraft, string>> = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Enter a class or program name.";
  else if (name.length < 2) errors.name = "Name must be at least 2 characters.";
  else if (name.length > 80) errors.name = "Keep name within 80 characters.";
  else if (
    existing.some(
      (c) =>
        c.id !== excludeId &&
        c.session_id === draft.session_id &&
        c.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    errors.name = "A class with this name already exists in this session.";
  }

  if (draft.description.trim().length > 240) {
    errors.description = "Keep description within 240 characters.";
  }
  if (!draft.session_id) errors.session_id = "Select an academic session.";

  const fee = parseRupeesToPaise(draft.monthly_fee_rupees);
  if (!fee.ok) errors.monthly_fee_rupees = fee.error;

  if (!excludeId && draft.auto_create_batch) {
    const bName = draft.default_batch_name.trim();
    if (bName.length > 60) {
      errors.default_batch_name =
        "Keep default batch name within 60 characters.";
    }
  }
  return errors;
}

export function validateBatchDraft(
  draft: BatchDraft,
  existing: BatchRecord[],
  students: Pick<StudentRecord, "batch_id" | "active">[],
  excludeId?: string,
): Partial<Record<keyof BatchDraft, string>> {
  const errors: Partial<Record<keyof BatchDraft, string>> = {};
  const name = draft.name.trim();

  if (!draft.class_id) errors.class_id = "Select a class.";
  if (!name) errors.name = "Enter a batch name.";
  else if (name.length < 2) errors.name = "Name must be at least 2 characters.";
  else if (name.length > 60) errors.name = "Keep name within 60 characters.";
  else if (
    existing.some(
      (b) =>
        b.id !== excludeId &&
        b.class_id === draft.class_id &&
        b.session_id === draft.session_id &&
        b.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    errors.name =
      "A batch with this name already exists in this class and session.";
  }

  if (
    (draft.start_time && !draft.end_time) ||
    (!draft.start_time && draft.end_time)
  ) {
    errors.end_time = "Set both start and end time, or leave both empty.";
  } else if (
    draft.start_time &&
    draft.end_time &&
    draft.end_time <= draft.start_time
  ) {
    errors.end_time = "End time must be after start time.";
  }

  const capRaw = draft.capacity.trim();
  if (capRaw) {
    if (!/^\d+$/.test(capRaw) || Number(capRaw) < 1) {
      errors.capacity = "Enter a whole number of 1 or more.";
    } else if (excludeId) {
      const enrolled = students.filter(
        (s) => s.active && s.batch_id === excludeId,
      ).length;
      if (Number(capRaw) < enrolled) {
        errors.capacity = `Cannot be less than ${enrolled} currently active students.`;
      }
    }
  }

  const fee = parseRupeesToPaise(draft.monthly_fee_rupees);
  if (!fee.ok) errors.monthly_fee_rupees = fee.error;

  return errors;
}

export function validateTransfer(
  student: Pick<StudentRecord, "id" | "batch_id" | "active"> & {
    admitted_on?: string;
    history?: StudentRecord["history"];
  },
  targetBatch: BatchRecord | undefined,
  students: Pick<StudentRecord, "batch_id" | "active">[],
  effectiveDate: string,
  today = todayInKolkata(),
  options?: {
    targetClass?: ClassProgram;
    targetSession?: AcademicSession;
  },
): string | null {
  if (!student.active)
    return "Reactivate the student before transferring batches.";
  if (!targetBatch) return "Select a destination batch.";
  if (options?.targetSession?.status === "archived") {
    return `Cannot transfer into archived session “${options.targetSession.name}”.`;
  }
  if (options?.targetClass?.status === "archived") {
    return `Cannot transfer into archived class “${options.targetClass.name}”.`;
  }
  if (
    options &&
    (!options.targetSession ||
      !options.targetClass ||
      targetBatch.class_id !== options.targetClass.id ||
      targetBatch.session_id !== options.targetSession.id ||
      options.targetClass.session_id !== options.targetSession.id)
  )
    return "Select a valid destination batch.";
  if (targetBatch.status !== "active")
    return "Archived batches cannot receive transferred students.";
  if (targetBatch.id === student.batch_id)
    return "Choose a different batch from the student’s current batch.";
  const occ = getBatchOccupancy(targetBatch, students);
  if (occ.isFull) {
    return `${targetBatch.name} is full (${occ.activeCount}/${occ.capacity}). Choose another batch or increase its capacity.`;
  }
  if (!isValidCalendarDate(effectiveDate))
    return "Enter a valid effective date.";
  if (effectiveDate > today) return "Effective date cannot be in the future.";
  if (
    student.history?.some(
      (e) =>
        (e.action === "Transferred" || e.action === "Reactivated") &&
        e.date.slice(0, 10) > effectiveDate,
    )
  )
    return "Effective date cannot precede the last transfer or reactivation.";
  if (student.admitted_on && effectiveDate < student.admitted_on) {
    return `Effective date cannot be before admission date (${formatReadableDate(student.admitted_on)}).`;
  }
  return null;
}

// Pick the default active batch for a class, or the first active batch if none marked default.
export function pickDefaultBatch(
  classId: string,
  batches: BatchRecord[],
): BatchRecord | undefined {
  const active = batches.filter(
    (b) => b.class_id === classId && b.status === "active",
  );
  return active.find((b) => b.is_default) ?? active[0];
}
