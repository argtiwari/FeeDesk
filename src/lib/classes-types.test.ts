import { describe, expect, it } from "vitest";
import {
  checkAdmissionCapacity,
  checkBulkBatchCapacity,
  formatBatchSchedule,
  formatBatchTransferLabel,
  formatPaiseINR,
  formatReadableDate,
  formatSessionRange,
  getBatchFeeSource,
  getBatchOccupancy,
  parseRupeesToPaise,
  pickDefaultBatch,
  validateBatchDraft,
  validateClassDraft,
  validateTransfer,
  type AcademicSession,
  type BatchRecord,
  type ClassProgram,
} from "./classes-types";

const classes: ClassProgram[] = [
  {
    id: "c1",
    session_id: "s1",
    name: "Senior Youth",
    monthly_fee_paise: 400000,
    status: "active",
    created_at: "2026-04-01",
  },
];

const batches: BatchRecord[] = [
  {
    id: "b1",
    class_id: "c1",
    session_id: "s1",
    name: "U-16 Boys",
    is_default: true,
    start_time: "16:00",
    end_time: "17:30",
    days: ["Mon", "Wed", "Fri"],
    capacity: 2,
    status: "active",
    created_at: "2026-04-01",
  },
  {
    id: "b2",
    class_id: "c1",
    session_id: "s1",
    name: "Weekend Slot",
    is_default: false,
    capacity: 1,
    status: "active",
    created_at: "2026-04-01",
  },
  {
    id: "b3",
    class_id: "c1",
    session_id: "s1",
    name: "Old Batch",
    is_default: false,
    status: "archived",
    created_at: "2026-01-01",
  },
];

const students = [
  { id: "st1", batch_id: "b1", active: true },
  { id: "st2", batch_id: "b1", active: false },
  { id: "st3", batch_id: "b2", active: true },
];

describe("classes-types", () => {
  it("converts integer paise without floating point drift", () => {
    expect(formatPaiseINR(400000)).toBe("₹4,000");
    expect(formatPaiseINR(125050)).toBe("₹1,250.50");
    expect(parseRupeesToPaise("1,500.25")).toEqual({ ok: true, value: 150025 });
    expect(parseRupeesToPaise("0")).toEqual({ ok: true, value: 0 });
    expect(parseRupeesToPaise("12.345").ok).toBe(false);
    expect(parseRupeesToPaise("-10").ok).toBe(false);
  });

  it("formats schedule neatly", () => {
    expect(formatBatchSchedule(batches[0])).toBe(
      "Mon, Wed, Fri · 4:00 pm – 5:30 pm",
    );
    expect(formatBatchSchedule(batches[1])).toBe("Flexible schedule");
  });

  it("counts only active students toward batch capacity", () => {
    const occ = getBatchOccupancy(batches[0], students);
    expect(occ.activeCount).toBe(1);
    expect(occ.inactiveCount).toBe(1);
    expect(occ.seatsLeft).toBe(1);
    expect(occ.isFull).toBe(false);
  });

  it("prevents duplicate class and batch names in the same scope", () => {
    const cErr = validateClassDraft(
      {
        name: "senior youth",
        description: "",
        session_id: "s1",
        monthly_fee_rupees: "3000",
        auto_create_batch: true,
        default_batch_name: "",
      },
      classes,
    );
    expect(cErr.name).toBeTruthy();

    const bErr = validateBatchDraft(
      {
        class_id: "c1",
        session_id: "s1",
        name: "u-16 boys",
        start_time: "18:00",
        end_time: "17:00",
        days: [],
        capacity: "0",
        monthly_fee_rupees: "",
      },
      batches,
      students,
    );
    expect(bErr.name).toBeTruthy();
    expect(bErr.end_time).toBeTruthy();
    expect(bErr.capacity).toBeTruthy();
  });

  it("prevents shrinking batch capacity below active enrolled count", () => {
    const err = validateBatchDraft(
      {
        class_id: "c1",
        session_id: "s1",
        name: "U-16 Boys",
        start_time: "",
        end_time: "",
        days: [],
        capacity: "0",
        monthly_fee_rupees: "",
      },
      batches,
      [...students, { id: "st4", batch_id: "b1", active: true }],
      "b1",
    );
    expect(err.capacity).toBeTruthy();

    const errLow = validateBatchDraft(
      {
        class_id: "c1",
        session_id: "s1",
        name: "U-16 Boys",
        start_time: "",
        end_time: "",
        days: [],
        capacity: "1",
        monthly_fee_rupees: "",
      },
      batches,
      [...students, { id: "st4", batch_id: "b1", active: true }],
      "b1",
    );
    expect(errLow.capacity).toContain("2");
  });

  it("enforces single-batch transfer rules, archive block and capacity overflow", () => {
    expect(
      validateTransfer(
        students[0],
        batches[2],
        students,
        "2026-12-25",
        "2026-12-25",
      ),
    ).toContain("Archived");
    expect(
      validateTransfer(
        students[0],
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
      ),
    ).toContain("different");
    expect(
      validateTransfer(
        students[0],
        batches[1],
        students,
        "2026-12-25",
        "2026-12-25",
      ),
    ).toContain("full");
    expect(
      validateTransfer(
        students[1],
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
      ),
    ).toContain("Reactivate");
    expect(
      validateTransfer(
        students[2],
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
      ),
    ).toBeNull();
  });

  it("picks default active batch and ignores archived batches", () => {
    expect(pickDefaultBatch("c1", batches)?.id).toBe("b1");
    expect(
      pickDefaultBatch("c1", [
        { ...batches[0], status: "archived" },
        batches[1],
        batches[2],
      ])?.id,
    ).toBe("b2");
  });

  it("formats readable dates, session ranges, fee sources, and transfer labels", () => {
    const dated: AcademicSession = {
      id: "s1",
      name: "2026–27",
      kind: "dated",
      starts_on: "2026-04-01",
      ends_on: "2027-03-31",
      status: "active",
    };
    const ongoing: AcademicSession = {
      id: "s2",
      name: "Ongoing",
      kind: "ongoing",
      status: "active",
    };
    expect(formatReadableDate("2026-04-01")).toBe("1 Apr 2026");
    expect(formatSessionRange(dated)).toBe("1 Apr 2026 – 31 Mar 2027");
    expect(formatSessionRange(ongoing)).toBe("Year-round rolling enrollment");
    expect(getBatchFeeSource(batches[0], classes[0])).toBe("default");
    expect(
      getBatchFeeSource(
        { ...batches[0], monthly_fee_paise: 350000 },
        classes[0],
      ),
    ).toBe("override");
    expect(formatBatchTransferLabel(classes[0], batches[0], dated)).toBe(
      "Senior Youth → U-16 Boys (2026–27)",
    );
  });

  it("enforces institute and batch capacity for admission, reactivation, and CSV import", () => {
    const activeSession: AcademicSession = {
      id: "s1",
      name: "2026–27",
      kind: "dated",
      starts_on: "2026-04-01",
      ends_on: "2027-03-31",
      status: "active",
    };
    const archivedSession: AcademicSession = {
      ...activeSession,
      status: "archived",
    };
    // Institute plan full
    expect(
      checkAdmissionCapacity(
        batches[0],
        classes[0],
        activeSession,
        students,
        49,
        49,
      ),
    ).toMatchObject({ ok: false, code: "plan" });
    // Batch full (b2 has 1/1)
    expect(
      checkAdmissionCapacity(
        batches[1],
        classes[0],
        activeSession,
        students,
        10,
        49,
      ),
    ).toMatchObject({ ok: false, code: "batch" });
    // Archived batch / class / session
    expect(
      checkAdmissionCapacity(
        batches[2],
        classes[0],
        activeSession,
        students,
        10,
        49,
      ),
    ).toMatchObject({ ok: false, code: "archived" });
    expect(
      checkAdmissionCapacity(
        batches[0],
        { ...classes[0], status: "archived" },
        activeSession,
        students,
        10,
        49,
      ),
    ).toMatchObject({ ok: false, code: "archived" });
    expect(
      checkAdmissionCapacity(
        batches[0],
        classes[0],
        archivedSession,
        students,
        10,
        49,
      ),
    ).toMatchObject({ ok: false, code: "archived" });
    // Open batch passes
    expect(
      checkAdmissionCapacity(
        batches[0],
        classes[0],
        activeSession,
        students,
        10,
        49,
      ),
    ).toEqual({ ok: true });

    // CSV import: institute plan has room (2/49 -> 4/49), but b1 only has 1 seat left (1/2)
    const bulk = checkBulkBatchCapacity(
      ["b1", "b1"],
      batches,
      classes,
      students,
      2,
      49,
    );
    expect(bulk.exceedsPlanLimit).toBe(false);
    expect(bulk.batchOverflows).toHaveLength(1);
    expect(bulk.batchOverflows[0]).toMatchObject({
      batchId: "b1",
      current: 1,
      adding: 2,
      capacity: 2,
      overflow: 1,
    });
  });

  it("blocks transfers to archived classes/sessions or before admission date, and preserves plan-cap transfers", () => {
    const archivedClass: ClassProgram = { ...classes[0], status: "archived" };
    const archivedSession: AcademicSession = {
      id: "s1",
      name: "2025–26",
      kind: "dated",
      status: "archived",
    };
    const activeStudentWithDate = {
      ...students[2],
      admitted_on: "2026-06-15",
    };
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
        {
          targetClass: archivedClass,
        },
      ),
    ).toContain("archived class");
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
        {
          targetSession: archivedSession,
        },
      ),
    ).toContain("archived session");
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-06-10",
        "2026-12-25",
      ),
    ).toContain("before admission date");
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-12-26",
        "2026-12-25",
      ),
    ).toContain("future");
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-02-30",
        "2026-12-25",
      ),
    ).toContain("valid effective date");
    // Plan capacity is intentionally NOT checked during transfers of active students.
    expect(
      validateTransfer(
        activeStudentWithDate,
        batches[0],
        students,
        "2026-12-25",
        "2026-12-25",
        {
          targetClass: classes[0],
          targetSession: {
            id: "s1",
            name: "2026–27",
            kind: "dated",
            status: "active",
          },
        },
      ),
    ).toBeNull();
  });
});

it("rejects orphan batches and out-of-order transfers", () => {
  const session: AcademicSession = {
    id: "s1",
    name: "Current",
    kind: "dated",
    status: "active",
  };
  expect(
    checkAdmissionCapacity(batches[0], undefined, session, students, 3, 49).ok,
  ).toBe(false);
  expect(
    checkAdmissionCapacity(
      batches[0],
      classes[0],
      { ...session, id: "another" },
      students,
      3,
      49,
    ).ok,
  ).toBe(false);
  expect(
    validateTransfer(
      {
        ...students[2],
        history: [
          {
            action: "Transferred",
            id: "1",
            date: "2026-12-20",
            note: "Transfer",
            actor: "Admin",
          },
        ],
      },
      batches[0],
      students,
      "2026-12-19",
      "2026-12-25",
    ),
  ).toContain("last transfer");
});
