import { describe, expect, it } from "vitest";
import {
  buildImportErrorCsv,
  buildStudentsCsv,
  checkDuplicates,
  emptyDraft,
  escapeCsvCell,
  findGuardianMatches,
  isValidCalendarDate,
  nextStudentCode,
  normalizeMobile,
  parseCsv,
  suggestMapping,
  validateCsvRows,
  validateStudentDraft,
  type BatchOption,
  type StudentRecord,
} from "./student-types";

const batches: BatchOption[] = [
  {
    id: "b1",
    className: "Senior Youth",
    name: "U-16 Boys",
    sessionName: "2026–27",
    label: "U-16 Boys",
  },
  {
    id: "b2",
    className: "Junior Youth",
    name: "U-13 Girls",
    sessionName: "2026–27",
    label: "U-13 Girls",
  },
];

const existing: StudentRecord[] = [
  {
    id: "1",
    student_id: "STU-0001",
    admission_number: "ADM-001",
    name: "Aarav Singh",
    guardian_name: "Rakesh Singh",
    guardian_relation: "Father",
    mobile: "9876543210",
    batch_id: "b1",
    admitted_on: "2026-04-04",
    active: true,
    address: "Sector 62, Noida",
    created_at: "2026-04-04",
    updated_at: "2026-04-04",
  },
  {
    id: "2",
    student_id: "STU-0002",
    name: "Old Student",
    guardian_name: "Parent",
    mobile: "9811112222",
    batch_id: "b1",
    admitted_on: "2026-01-01",
    active: false,
    deactivated_on: "2026-02-01",
    deactivation_reason: "Completed course",
    created_at: "2026-01-01",
    updated_at: "2026-02-01",
  },
];

describe("student-types", () => {
  it("normalizes Indian mobile numbers", () => {
    expect(normalizeMobile("+91 98765-43210")).toBe("9876543210");
    expect(normalizeMobile("09876543210")).toBe("9876543210");
    expect(normalizeMobile("98765 43210")).toBe("9876543210");
  });

  it("validates real calendar dates", () => {
    expect(isValidCalendarDate("2026-12-25")).toBe(true);
    expect(isValidCalendarDate("2026-02-31")).toBe(false);
    expect(isValidCalendarDate("not-a-date")).toBe(false);
  });

  it("generates sequential STU IDs skipping inactive and case-insensitive collisions", () => {
    const result = nextStudentCode(
      [...existing, { student_id: "stu-0003" }],
      1,
    );
    expect(result.code).toBe("STU-0004");
    expect(result.nextNumber).toBe(4);
  });

  it("finds guardian matches and distinguishes duplicates from shared mobile", () => {
    const matches = findGuardianMatches("98765 43210", existing);
    expect(matches).toHaveLength(1);
    expect(matches[0].guardian_name).toBe("Rakesh Singh");
    expect(matches[0].students[0].student_id).toBe("STU-0001");

    const shared = checkDuplicates(
      { name: "Ananya Singh", mobile: "9876543210", batch_id: "b2" },
      existing,
    );
    expect(shared.exactMatches).toHaveLength(0);
    expect(shared.mobileMatches).toHaveLength(1);

    const dup = checkDuplicates(
      { name: "  aarav  singh ", mobile: "9876543210", batch_id: "b1" },
      existing,
    );
    expect(dup.exactMatches).toHaveLength(1);
    expect(dup.mobileMatches).toHaveLength(0);
  });

  it("validates required admission fields, WhatsApp number and dates", () => {
    const invalid = validateStudentDraft(
      {
        ...emptyDraft("2026-12-25"),
        mobile: "12345",
        alternate_mobile: "12345",
        whatsapp_same: false,
        whatsapp_mobile: "5000000000",
        admitted_on: "2026-02-31",
      },
      "2026-12-25",
    );
    expect(invalid.name).toBeTruthy();
    expect(invalid.guardian_name).toBeTruthy();
    expect(invalid.mobile).toBeTruthy();
    expect(invalid.alternate_mobile).toBeTruthy();
    expect(invalid.whatsapp_mobile).toBeTruthy();
    expect(invalid.batch_id).toBeTruthy();
    expect(invalid.admitted_on).toBeTruthy();
  });

  it("protects CSV exports against spreadsheet formula injection", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+12345")).toBe("'+12345");
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("Normal Name")).toBe("Normal Name");

    const csv = buildStudentsCsv(
      [{ ...existing[0], remarks: '=HYPERLINK("https://evil.example")' }],
      new Map(batches.map((b) => [b.id, b])),
    );
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("ADM-001");
  });

  it("detects in-file CSV duplicates, invalid dates, and builds downloadable error report", () => {
    const rows = parseCsv(
      [
        "Student Name,Guardian Name,Mobile,Batch,Admission Date,Admission Number",
        "Nikhil Pandey,Suresh Pandey,9820111222,U-16 Boys,25/12/2026,ADM-041",
        "Nikhil Pandey,Suresh Pandey,9820111222,U-16 Boys,25/12/2026,ADM-041",
        "Aarav Singh,Rakesh Singh,9876543210,U-16 Boys,2026-12-25,ADM-001",
        "Bad Row,Parent,123,Unknown Batch,2026-02-31,",
      ].join("\r\n"),
    );
    const mapping = suggestMapping(rows[0]);
    expect(mapping.admission_number).toBe(5);
    const validated = validateCsvRows(
      rows.slice(1),
      mapping,
      batches,
      existing,
      "2026-12-25",
    );
    expect(validated[0].errors).toHaveLength(0);
    expect(validated[0].exactDuplicate).toBe(false);
    expect(validated[1].exactDuplicate).toBe(true);
    expect(validated[1].duplicateSource).toBe("file");
    expect(validated[2].exactDuplicate).toBe(true);
    expect(validated[2].duplicateSource).toBe("existing");
    expect(validated[3].errors.length).toBeGreaterThanOrEqual(3);

    const errCsv = buildImportErrorCsv(validated);
    expect(errCsv).toContain("Bad Row");
    expect(errCsv).toContain("Duplicate of another row in this CSV");
  });
});

it("requires a unique batch match for CSV admissions", () => {
  const options = batches.map((b) => ({
    ...b,
    name: "Morning",
    label: b.className + " · Morning",
  }));
  const rows = validateCsvRows(
    [["Morning"], ["b2"]],
    { batch: 0 },
    options,
    [],
  );
  expect(rows[0].errors.join()).toMatch(/Ambiguous batch/);
  expect(rows[0].draft.batch_id).toBe("");
  expect(rows[1].draft.batch_id).toBe("b2");
  expect(escapeCsvCell("  =1+1")).toContain("'  =1+1");
});
