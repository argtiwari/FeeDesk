export type UserRole = "admin" | "accountant";
export type Gender = "Male" | "Female" | "Other" | "";
export type GuardianRelation =
  "Father" | "Mother" | "Guardian" | "Relative" | "";

export type EnrollmentEvent = {
  id: string;
  date: string; // YYYY-MM-DD (Asia/Kolkata) or ISO timestamp
  action:
    | "Baseline"
    | "Admitted"
    | "Imported"
    | "Updated"
    | "Transferred"
    | "Deactivated"
    | "Reactivated";
  note: string;
  actor: string;
};

export type InstituteProfile = {
  name: string;
  codePrefix: string; // Visual tag only; canonical student_id stays STU-XXXX.
  logo: string;
  address: string;
  phone: string;
  email: string;
  session: string;
  userName: string;
};

export type BatchOption = {
  id: string;
  className: string;
  name: string;
  sessionName: string;
  label: string;
};

export type StudentRecord = {
  id: string; // UUID in DB
  student_id: string; // Permanent system-generated identifier e.g. STU-0001
  admission_number?: string; // Optional institute-defined identifier
  roll_number?: string; // Optional class/session-specific identifier
  name: string;
  guardian_name: string;
  guardian_relation?: GuardianRelation;
  father_name?: string;
  mother_name?: string;
  mobile: string; // 10-digit Indian primary mobile
  alternate_mobile?: string;
  whatsapp_same?: boolean;
  whatsapp_mobile?: string;
  batch_id: string;
  admitted_on: string; // YYYY-MM-DD in Asia/Kolkata
  active: boolean;
  date_of_birth?: string;
  gender?: Gender;
  previous_school?: string;
  address?: string;
  remarks?: string;
  created_at: string;
  updated_at: string;
  deactivated_on?: string;
  deactivation_reason?: string;
  history?: EnrollmentEvent[];
};

export type StudentDraft = {
  name: string;
  guardian_name: string;
  guardian_relation: GuardianRelation;
  father_name: string;
  mother_name: string;
  mobile: string;
  alternate_mobile: string;
  whatsapp_same: boolean;
  whatsapp_mobile: string;
  batch_id: string;
  admitted_on: string;
  admission_number: string;
  roll_number: string;
  date_of_birth: string;
  gender: Gender;
  previous_school: string;
  address: string;
  remarks: string;
};

export type FieldErrors = Partial<Record<keyof StudentDraft, string>>;

export type DuplicateCheck = {
  exactMatches: StudentRecord[];
  mobileMatches: StudentRecord[];
};

type GuardianRecord = Pick<
  StudentRecord,
  | "id"
  | "name"
  | "student_id"
  | "batch_id"
  | "guardian_name"
  | "mobile"
  | "guardian_relation"
  | "father_name"
  | "mother_name"
  | "alternate_mobile"
  | "whatsapp_same"
  | "whatsapp_mobile"
  | "address"
>;
export type GuardianSuggestion = {
  key: string;
  guardian_name: string;
  guardian_relation?: GuardianRelation;
  father_name?: string;
  mother_name?: string;
  mobile: string;
  alternate_mobile?: string;
  whatsapp_same: boolean;
  whatsapp_mobile?: string;
  address?: string;
  students: GuardianRecord[];
};

export const DEACTIVATION_REASONS = [
  "Family relocated / transferred",
  "Completed course / batch",
  "Paused for exams / personal reasons",
  "Health / injury break",
  "Other",
] as const;

export const GUARDIAN_RELATIONS: Exclude<GuardianRelation, "">[] = [
  "Father",
  "Mother",
  "Guardian",
  "Relative",
];

export function todayInKolkata(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
}

export function isValidCalendarDate(isoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const [y, m, d] = isoDate.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function formatDateIN(isoDate?: string): string {
  if (!isoDate || !isValidCalendarDate(isoDate)) return "—";
  const date = new Date(isoDate + "T00:00:00Z");
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function normalizeMobile(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function formatIndianMobile(mobile: string): string {
  const digits = normalizeMobile(mobile);
  if (digits.length !== 10) return mobile;
  return digits.slice(0, 5) + " " + digits.slice(5);
}

export function effectiveWhatsAppNumber(
  s: Pick<StudentRecord, "mobile" | "whatsapp_same" | "whatsapp_mobile">,
): string | null {
  if (s.whatsapp_same === false) {
    const num = normalizeMobile(s.whatsapp_mobile ?? "");
    return /^[6-9]\d{9}$/.test(num) ? num : null;
  }
  const primary = normalizeMobile(s.mobile);
  return /^[6-9]\d{9}$/.test(primary) ? primary : null;
}

// Mirrors fee_private.assign_student_id(): STU-0001+, skipping existing case-insensitive IDs
// including inactive records so permanent historical IDs are never reused.
export function nextStudentCode(
  students: Pick<StudentRecord, "student_id">[],
  lastNumber: number,
): { code: string; nextNumber: number } {
  const used = new Set(students.map((s) => s.student_id.toLowerCase()));
  let n = lastNumber;
  while (true) {
    n += 1;
    const suffix = String(n).padStart(Math.max(4, String(n).length), "0");
    const candidate = "STU-" + suffix;
    if (!used.has(candidate.toLowerCase())) {
      return { code: candidate, nextNumber: n };
    }
  }
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts
    .slice(0, 2)
    .map((p) => Array.from(p)[0]?.toUpperCase() ?? "")
    .join("");
}

export function avatarTone(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++)
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(hash) % 5;
}

export function emptyDraft(defaultDate = todayInKolkata()): StudentDraft {
  return {
    name: "",
    guardian_name: "",
    guardian_relation: "",
    father_name: "",
    mother_name: "",
    mobile: "",
    alternate_mobile: "",
    whatsapp_same: true,
    whatsapp_mobile: "",
    batch_id: "",
    admitted_on: defaultDate,
    admission_number: "",
    roll_number: "",
    date_of_birth: "",
    gender: "",
    previous_school: "",
    address: "",
    remarks: "",
  };
}

export function studentToDraft(s: StudentRecord): StudentDraft {
  return {
    name: s.name,
    guardian_name: s.guardian_name,
    guardian_relation: s.guardian_relation ?? "",
    father_name: s.father_name ?? "",
    mother_name: s.mother_name ?? "",
    mobile: s.mobile,
    alternate_mobile: s.alternate_mobile ?? "",
    whatsapp_same: s.whatsapp_same !== false,
    whatsapp_mobile: s.whatsapp_mobile ?? "",
    batch_id: s.batch_id,
    admitted_on: s.admitted_on,
    admission_number: s.admission_number ?? "",
    roll_number: s.roll_number ?? "",
    date_of_birth: s.date_of_birth ?? "",
    gender: s.gender ?? "",
    previous_school: s.previous_school ?? "",
    address: s.address ?? "",
    remarks: s.remarks ?? "",
  };
}

export function validateStudentDraft(
  draft: StudentDraft,
  today = todayInKolkata(),
): FieldErrors {
  const errors: FieldErrors = {};
  const name = draft.name.trim();
  const guardian = draft.guardian_name.trim();
  const mobile = normalizeMobile(draft.mobile);
  const alt = normalizeMobile(draft.alternate_mobile);
  const wa = normalizeMobile(draft.whatsapp_mobile);

  if (!name) errors.name = "Enter the student’s full name.";
  else if (name.length < 2) errors.name = "Name must be at least 2 characters.";
  else if (name.length > 100) errors.name = "Keep name within 100 characters.";

  if (!guardian) errors.guardian_name = "Enter the parent or guardian name.";
  else if (guardian.length < 2)
    errors.guardian_name = "Guardian name must be at least 2 characters.";
  else if (guardian.length > 100)
    errors.guardian_name = "Keep guardian name within 100 characters.";

  if (draft.father_name.trim().length > 100)
    errors.father_name = "Keep father’s name within 100 characters.";
  if (draft.mother_name.trim().length > 100)
    errors.mother_name = "Keep mother’s name within 100 characters.";

  if (!mobile) errors.mobile = "Enter a 10-digit Indian mobile number.";
  else if (!/^[6-9]\d{9}$/.test(mobile))
    errors.mobile = "Enter a valid 10-digit number starting with 6–9.";

  if (draft.alternate_mobile.trim() && !/^[6-9]\d{9}$/.test(alt))
    errors.alternate_mobile =
      "Enter a valid 10-digit number starting with 6–9.";
  else if (alt && alt === mobile)
    errors.alternate_mobile =
      "Alternate number must differ from primary mobile.";

  if (!draft.whatsapp_same && draft.whatsapp_mobile.trim()) {
    if (!/^[6-9]\d{9}$/.test(wa))
      errors.whatsapp_mobile =
        "Enter a valid 10-digit WhatsApp number starting with 6–9.";
  }

  if (!draft.batch_id) errors.batch_id = "Select a class / batch.";

  if (!draft.admitted_on) errors.admitted_on = "Select an admission date.";
  else if (!isValidCalendarDate(draft.admitted_on))
    errors.admitted_on = "Enter a valid calendar date.";
  else if (draft.admitted_on > today)
    errors.admitted_on = "Admission date cannot be in the future.";

  if (draft.date_of_birth) {
    if (!isValidCalendarDate(draft.date_of_birth))
      errors.date_of_birth = "Enter a valid date of birth.";
    else if (draft.date_of_birth > today)
      errors.date_of_birth = "Date of birth cannot be in the future.";
  }

  if (draft.admission_number.trim().length > 40)
    errors.admission_number = "Keep admission number within 40 characters.";
  if (draft.roll_number.trim().length > 30)
    errors.roll_number = "Keep roll number within 30 characters.";
  if (draft.previous_school.trim().length > 120)
    errors.previous_school = "Keep previous school name within 120 characters.";
  if (draft.address.trim().length > 300)
    errors.address = "Keep address within 300 characters.";
  if (draft.remarks.trim().length > 400)
    errors.remarks = "Keep remarks within 400 characters.";

  return errors;
}

// Groups existing records matching a complete valid 10-digit Indian mobile number
// so operators can explicitly choose "Use guardian details" or "Continue separately".
export function findGuardianMatches(
  rawMobile: string,
  students: GuardianRecord[],
  excludeId?: string,
): GuardianSuggestion[] {
  const mobile = normalizeMobile(rawMobile);
  if (!/^[6-9]\d{9}$/.test(mobile)) return [];

  const groups = new Map<string, GuardianSuggestion>();
  for (const s of students) {
    if (excludeId && s.id === excludeId) continue;
    if (normalizeMobile(s.mobile) !== mobile) continue;
    const key = s.guardian_name.trim().toLowerCase().replace(/\s+/g, " ");
    const existing = groups.get(key);
    if (existing) {
      existing.students.push(s);
      if (!existing.guardian_relation && s.guardian_relation)
        existing.guardian_relation = s.guardian_relation;
      if (!existing.father_name && s.father_name)
        existing.father_name = s.father_name;
      if (!existing.mother_name && s.mother_name)
        existing.mother_name = s.mother_name;
      if (!existing.alternate_mobile && s.alternate_mobile)
        existing.alternate_mobile = s.alternate_mobile;
      if (!existing.address && s.address) existing.address = s.address;
    } else {
      groups.set(key, {
        key,
        guardian_name: s.guardian_name,
        guardian_relation: s.guardian_relation,
        father_name: s.father_name,
        mother_name: s.mother_name,
        mobile: normalizeMobile(s.mobile),
        alternate_mobile: s.alternate_mobile,
        whatsapp_same: s.whatsapp_same !== false,
        whatsapp_mobile: s.whatsapp_mobile,
        address: s.address,
        students: [s],
      });
    }
  }
  return [...groups.values()];
}

// Separates potential duplicate admissions (same normalized name + mobile or same name + batch)
// from legitimate shared-mobile guardian matches (never silently treated as duplicates).
export function checkDuplicates(
  candidate: Pick<StudentDraft, "name" | "mobile" | "batch_id">,
  students: StudentRecord[],
  excludeId?: string,
): DuplicateCheck {
  const name = candidate.name.trim().toLowerCase().replace(/\s+/g, " ");
  const mobile = normalizeMobile(candidate.mobile);
  const validMobile = /^[6-9]\d{9}$/.test(mobile);

  if (!name && !validMobile) return { exactMatches: [], mobileMatches: [] };

  const exactMatches: StudentRecord[] = [];
  const mobileMatches: StudentRecord[] = [];

  for (const s of students) {
    if (excludeId && s.id === excludeId) continue;
    const sameName =
      name.length >= 2 &&
      s.name.trim().toLowerCase().replace(/\s+/g, " ") === name;
    const sameMobile = validMobile && normalizeMobile(s.mobile) === mobile;
    const sameBatch =
      Boolean(candidate.batch_id) && s.batch_id === candidate.batch_id;

    if (sameName && (sameMobile || sameBatch)) {
      exactMatches.push(s);
    } else if (sameMobile && !sameName) {
      mobileMatches.push(s);
    }
  }

  return { exactMatches, mobileMatches };
}

// --- Formula-injection-safe CSV export helpers ---

const FORMULA_PREFIX = /^(?:\s*[=+\-@]|[\t\r\n])/;

export function escapeCsvCell(
  raw: string | number | boolean | null | undefined,
): string {
  const str = raw == null ? "" : String(raw);
  const safe = FORMULA_PREFIX.test(str) ? "'" + str : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildStudentsCsv(
  students: StudentRecord[],
  batchMap: Map<string, BatchOption>,
): string {
  const header = [
    "Student ID",
    "Admission Number",
    "Roll Number",
    "Student Name",
    "Status",
    "Class",
    "Batch",
    "Academic Session",
    "Admission Date",
    "Guardian Name",
    "Guardian Relation",
    "Father Name",
    "Mother Name",
    "Primary Mobile",
    "Alternate Mobile",
    "WhatsApp Mobile",
    "Date of Birth",
    "Gender",
    "Previous School",
    "Address",
    "Remarks",
    "Deactivated On",
    "Deactivation Reason",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const s of students) {
    const b = batchMap.get(s.batch_id);
    const wa = effectiveWhatsAppNumber(s);
    lines.push(
      [
        s.student_id,
        s.admission_number ?? "",
        s.roll_number ?? "",
        s.name,
        s.active ? "Active" : "Inactive",
        b?.className ?? "",
        b?.label ?? "",
        b?.sessionName ?? "",
        s.admitted_on,
        s.guardian_name,
        s.guardian_relation ?? "",
        s.father_name ?? "",
        s.mother_name ?? "",
        s.mobile,
        s.alternate_mobile ?? "",
        wa ?? "",
        s.date_of_birth ?? "",
        s.gender ?? "",
        s.previous_school ?? "",
        s.address ?? "",
        s.remarks ?? "",
        s.deactivated_on ?? "",
        s.deactivation_reason ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}

// --- Zero-dependency RFC-4180 CSV parser & bulk import validator ---

export const importFields = [
  { key: "name", label: "Student name", required: true },
  { key: "guardian_name", label: "Guardian name", required: true },
  { key: "mobile", label: "Mobile number", required: true },
  { key: "batch", label: "Class / Batch", required: true },
  { key: "admitted_on", label: "Admission date", required: false },
  { key: "admission_number", label: "Admission number", required: false },
  { key: "roll_number", label: "Roll number", required: false },
  { key: "guardian_relation", label: "Guardian relation", required: false },
  { key: "father_name", label: "Father's name", required: false },
  { key: "mother_name", label: "Mother's name", required: false },
  { key: "alternate_mobile", label: "Alternate mobile", required: false },
  { key: "date_of_birth", label: "Date of birth", required: false },
  { key: "gender", label: "Gender", required: false },
  { key: "previous_school", label: "Previous school", required: false },
  { key: "address", label: "Address", required: false },
  { key: "remarks", label: "Remarks", required: false },
] as const;

export type ImportFieldKey = (typeof importFields)[number]["key"];
export type ColumnMapping = Partial<Record<ImportFieldKey, number>>;

export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const headerHints: Record<ImportFieldKey, RegExp> = {
  name: /^(student(\s*name)?|full\s*name|name)$/i,
  guardian_name: /^(guardian(\s*name)?|parent(\s*name)?)$/i,
  mobile:
    /^(mobile(\s*number)?|phone(\s*number)?|contact(\s*number)?|primary\s*mobile)$/i,
  batch: /^(batch|class(\s*\/?\s*batch)?|group|section)$/i,
  admitted_on: /^(admission\s*date|admitted(\s*on)?|join(ing)?\s*date)$/i,
  admission_number: /^(admission(\s*no\.?|\s*number)|adm\.?\s*no\.?)$/i,
  roll_number: /^(roll(\s*no\.?|\s*number)?)$/i,
  guardian_relation: /^(relation(ship)?|guardian\s*relation)$/i,
  father_name: /^(father('?s)?(\s*name)?)$/i,
  mother_name: /^(mother('?s)?(\s*name)?)$/i,
  alternate_mobile: /^(alt(ernate)?\s*(mobile|phone|number))$/i,
  date_of_birth: /^(dob|date\s*of\s*birth|birth\s*date)$/i,
  gender: /^(gender|sex)$/i,
  previous_school: /^(previous\s*(school|institute)|last\s*school)$/i,
  address: /^(address|residence)$/i,
  remarks: /^(remarks?|notes?)$/i,
};

export function suggestMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const usedCols = new Set<number>();
  for (const field of importFields) {
    const idx = headers.findIndex(
      (h, i) => !usedCols.has(i) && headerHints[field.key].test(h.trim()),
    );
    if (idx >= 0) {
      mapping[field.key] = idx;
      usedCols.add(idx);
    }
  }
  return mapping;
}

export type CsvImportRow = {
  rowNumber: number;
  draft: StudentDraft;
  errors: string[];
  exactDuplicate: boolean;
  duplicateSource?: "existing" | "file";
  duplicateReason?: string;
  sharedMobileWith?: string;
  batchMatchedLabel?: string;
};

function normalizeDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return trimmed;
}

function normalizeGender(raw: string): Gender {
  const v = raw.trim().toLowerCase();
  if (v === "m" || v === "male") return "Male";
  if (v === "f" || v === "female") return "Female";
  if (v === "other" || v === "o") return "Other";
  return "";
}

function normalizeRelation(raw: string): GuardianRelation {
  const v = raw.trim().toLowerCase();
  if (v === "father") return "Father";
  if (v === "mother") return "Mother";
  if (v === "guardian") return "Guardian";
  if (v === "relative") return "Relative";
  return "";
}

export function validateCsvRows(
  dataRows: string[][],
  mapping: ColumnMapping,
  batches: BatchOption[],
  existing: StudentRecord[],
  defaultDate = todayInKolkata(),
): CsvImportRow[] {
  const seenBatchPool: (StudentRecord & { _source?: "file" })[] = [...existing];
  const results: CsvImportRow[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const raw = dataRows[i];
    const read = (key: ImportFieldKey) => {
      const col = mapping[key];
      return col === undefined ? "" : (raw[col] ?? "").trim();
    };

    const batchText = read("batch");
    const matches = batches.filter(
      (b) =>
        b.label.toLowerCase() === batchText.toLowerCase() ||
        b.name.toLowerCase() === batchText.toLowerCase() ||
        b.id.toLowerCase() === batchText.toLowerCase(),
    );

    const matchedBatch = matches.length === 1 ? matches[0] : undefined;
    const admittedRaw = read("admitted_on");
    const dobRaw = read("date_of_birth");
    const genderRaw = read("gender");
    const relRaw = read("guardian_relation");

    const draft: StudentDraft = {
      name: read("name"),
      guardian_name: read("guardian_name"),
      guardian_relation: normalizeRelation(relRaw),
      father_name: read("father_name"),
      mother_name: read("mother_name"),
      mobile: normalizeMobile(read("mobile")),
      alternate_mobile: normalizeMobile(read("alternate_mobile")),
      whatsapp_same: true,
      whatsapp_mobile: "",
      batch_id: matchedBatch?.id ?? "",
      admitted_on: admittedRaw ? normalizeDate(admittedRaw) : defaultDate,
      admission_number: read("admission_number"),
      roll_number: read("roll_number"),
      date_of_birth: dobRaw ? normalizeDate(dobRaw) : "",
      gender: normalizeGender(genderRaw),
      previous_school: read("previous_school"),
      address: read("address"),
      remarks: read("remarks"),
    };

    const fieldErrors = validateStudentDraft(draft, defaultDate);
    const errors = Object.values(fieldErrors).filter(Boolean);
    if (batchText && !matchedBatch) {
      const idx = errors.indexOf("Select a class / batch.");
      const msg =
        matches.length > 1
          ? `Ambiguous batch "${batchText}". Use a unique batch label or ID.`
          : `Unknown batch "${batchText}".`;
      if (idx >= 0) errors[idx] = msg;
      else errors.push(msg);
    }
    if (genderRaw && !draft.gender) {
      errors.push(`Unrecognized gender "${genderRaw}".`);
    }
    if (relRaw && !draft.guardian_relation) {
      errors.push(`Unrecognized guardian relation "${relRaw}".`);
    }

    const dup = errors.length
      ? { exactMatches: [], mobileMatches: [] }
      : checkDuplicates(draft, seenBatchPool);

    const firstDup = dup.exactMatches[0] as
      (StudentRecord & { _source?: "file" }) | undefined;
    const isFileDup = firstDup?._source === "file";

    const row: CsvImportRow = {
      rowNumber: i + 2,
      draft,
      errors,
      exactDuplicate: dup.exactMatches.length > 0,
      duplicateSource: firstDup ? (isFileDup ? "file" : "existing") : undefined,
      duplicateReason: firstDup
        ? isFileDup
          ? `Duplicate of another row in this CSV (${firstDup.name})`
          : `Matches existing record ${firstDup.name} (${firstDup.student_id})`
        : undefined,
      sharedMobileWith: dup.mobileMatches[0]?.name,
      batchMatchedLabel: matchedBatch?.label,
    };
    results.push(row);

    if (!errors.length && !row.exactDuplicate) {
      seenBatchPool.push({
        id: "staged-" + i,
        student_id: "STAGED-" + i,
        name: draft.name,
        guardian_name: draft.guardian_name,
        mobile: draft.mobile,
        batch_id: draft.batch_id,
        admitted_on: draft.admitted_on,
        active: true,
        created_at: defaultDate,
        updated_at: defaultDate,
        _source: "file",
      });
    }
  }

  return results;
}

export function buildImportErrorCsv(rows: CsvImportRow[]): string {
  const header = [
    "Row",
    "Student Name",
    "Guardian Name",
    "Mobile",
    "Status",
    "Errors / Details",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const r of rows) {
    if (!r.errors.length && !r.exactDuplicate) continue;
    lines.push(
      [
        r.rowNumber,
        r.draft.name,
        r.draft.guardian_name,
        r.draft.mobile,
        r.errors.length ? "Error" : "Duplicate",
        r.errors.length ? r.errors.join("; ") : (r.duplicateReason ?? ""),
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}

export function buildTemplateCsv(): string {
  return [
    "Student Name,Guardian Name,Mobile Number,Class / Batch,Admission Date,Admission Number,Roll Number,Guardian Relation,Father Name,Mother Name,Date of Birth,Gender,Previous School,Address,Remarks",
    'Kunal Tiwari,Sunil Tiwari,9811122233,U-16 Boys,2026-12-25,ADM-2026-040,R-109,Father,Sunil Tiwari,Meena Tiwari,2010-05-14,Male,DPS Noida,"Sector 18, Noida",Morning slot',
  ].join("\n");
}

export function buildSampleCsv(): string {
  return [
    "Student Name,Guardian Name,Mobile Number,Class / Batch,Admission Date,Admission Number,Roll Number,Guardian Relation,Father Name,Mother Name,Date of Birth,Gender,Previous School,Address,Remarks",
    'Nikhil Pandey,Suresh Pandey,9820111222,U-16 Boys,2026-12-20,ADM-2026-041,R-041,Father,Suresh Pandey,Anita Pandey,2010-07-09,Male,Ryan International,"Indirapuram, Ghaziabad",Trial selected',
    'Nikhil Pandey,Suresh Pandey,9820111222,U-16 Boys,2026-12-20,ADM-2026-041,R-041,Father,Suresh Pandey,Anita Pandey,2010-07-09,Male,Ryan International,"Indirapuram, Ghaziabad",Duplicate row in CSV',
    'Tanvi Singh,Rakesh Singh,9876543210,U-13 Girls,2026-12-22,ADM-2026-042,R-042,Father,Rakesh Singh,Kavita Singh,2013-03-18,Female,Amity Public School,"Sector 62, Noida",Same family mobile',
    'Aarav Singh,Rakesh Singh,9876543210,U-16 Boys,2026-12-10,ADM-2026-001,R-001,Father,Rakesh Singh,Kavita Singh,2010-08-14,Male,Amity Public School,"Sector 62, Noida",Matches existing student',
    'Kavita Sharma,Manoj Sharma,12345,U-13 Girls,2026-02-31,,,Father,Manoj Sharma,,2014-01-05,Female,,"Vaishali, Ghaziabad",Invalid phone and date',
    'Siddharth Bose,Anil Bose,9899001122,U-19 Senior,2026-12-22,,,Father,Anil Bose,,2008-11-21,Male,,"Noida Extension",Unknown batch row',
  ].join("\n");
}
