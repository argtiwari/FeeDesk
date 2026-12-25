"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  EllipsisVertical,
  Eye,
  FileSpreadsheet,
  History,
  Inbox,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import {
  createPrototypeStudents,
  INITIAL_LAST_STUDENT_NUMBER,
  PROTOTYPE_BATCHES,
  PROTOTYPE_INSTITUTE,
  PROTOTYPE_PLAN,
} from "@/lib/student-prototype";
import {
  buildStudentsCsv,
  DEACTIVATION_REASONS,
  effectiveWhatsAppNumber,
  formatDateIN,
  formatIndianMobile,
  nextStudentCode,
  normalizeMobile,
  todayInKolkata,
  type StudentDraft,
  type StudentRecord,
  type UserRole,
} from "@/lib/student-types";
import { StudentShell } from "./student-shell";
import { StudentAvatar } from "./student-avatar";
import { AdmissionDrawer } from "./admission-drawer";
import { StudentProfile } from "./student-profile";
import { AdmissionPrintView } from "./admission-print";
import { BulkImportDialog } from "./bulk-import";
import "./students.css";

type StatusFilter = "active" | "inactive" | "all";
const PAGE_SIZE = 10;

function downloadCsv(filename: string, content: string) {
  const blob = new Blob(["\uFEFF" + content], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function StudentManagementPrototype() {
  const params = useSearchParams();
  const [students, setStudents] = useState<StudentRecord[]>(() =>
    createPrototypeStudents(),
  );
  const [lastNumber, setLastNumber] = useState(INITIAL_LAST_STUDENT_NUMBER);
  const [role, setRole] = useState<UserRole>("admin");

  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const [narrowScreen, setNarrowScreen] = useState(false);
  const [classFilter, setClassFilter] = useState(
    () => params.get("class") ?? "",
  );
  const [batchFilter, setBatchFilter] = useState(
    () => params.get("batch") ?? "",
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => {
    const raw = params.get("status");
    return raw === "inactive" || raw === "all" ? raw : "active";
  });
  const [page, setPage] = useState(() => {
    const p = Number(params.get("page"));
    return Number.isInteger(p) && p > 0 ? p : 1;
  });

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [admissionState, setAdmissionState] = useState<
    { mode: "create" } | { mode: "edit"; student: StudentRecord } | null
  >(null);
  const [profileState, setProfileState] = useState<{
    id: string;
    section: "overview" | "history";
  } | null>(null);
  const [printStudent, setPrintStudent] = useState<StudentRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [moreStudent, setMoreStudent] = useState<StudentRecord | null>(null);
  const [quickDeactivate, setQuickDeactivate] = useState<StudentRecord | null>(
    null,
  );
  const [quickReason, setQuickReason] = useState<string>(
    DEACTIVATION_REASONS[0],
  );
  const [quickDate, setQuickDate] = useState<string>(todayInKolkata());
  const [toast, setToast] = useState<string>("");

  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const savedScrollRef = useRef<{ workspace: number; win: number }>({
    workspace: 0,
    win: 0,
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  // Sync filters and pagination to URL query params without reloading.
  useEffect(() => {
    const url = new URL(window.location.href);
    const setOrDel = (k: string, v: string, def = "") => {
      if (v && v !== def) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    };
    setOrDel("q", query.trim());
    setOrDel("class", classFilter);
    setOrDel("batch", batchFilter);
    setOrDel("status", statusFilter, "active");
    setOrDel("page", String(page), "1");
    window.history.replaceState(null, "", url);
  }, [query, classFilter, batchFilter, statusFilter, page]);

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 420px)");
    const sync = () => setNarrowScreen(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 3800);
  }, []);

  function captureReturnPoint(el?: EventTarget | null) {
    if (el instanceof HTMLElement) lastTriggerRef.current = el;
    const ws = document.querySelector(".workspace");
    savedScrollRef.current = {
      workspace: ws?.scrollTop ?? 0,
      win: window.scrollY,
    };
  }

  function restoreReturnPoint() {
    requestAnimationFrame(() => {
      const ws = document.querySelector(".workspace");
      if (ws) ws.scrollTop = savedScrollRef.current.workspace;
      window.scrollTo(0, savedScrollRef.current.win);
      lastTriggerRef.current?.focus({ preventScroll: true });
    });
  }

  const batchMap = useMemo(
    () => new Map(PROTOTYPE_BATCHES.map((b) => [b.id, b])),
    [],
  );
  const classes = useMemo(
    () => [...new Set(PROTOTYPE_BATCHES.map((b) => b.className))],
    [],
  );
  const visibleBatchOptions = useMemo(
    () =>
      classFilter
        ? PROTOTYPE_BATCHES.filter((b) => b.className === classFilter)
        : PROTOTYPE_BATCHES,
    [classFilter],
  );

  const activeCount = useMemo(
    () => students.filter((s) => s.active).length,
    [students],
  );
  const inactiveCount = students.length - activeCount;
  const seatsAvailable = Math.max(0, PROTOTYPE_PLAN.studentLimit - activeCount);
  const capacityPct = Math.min(
    100,
    Math.round((activeCount / PROTOTYPE_PLAN.studentLimit) * 100),
  );
  const capacityTone =
    seatsAvailable === 0 ? "danger" : capacityPct >= 85 ? "warning" : "ok";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return students.filter((s) => {
      if (statusFilter === "active" && !s.active) return false;
      if (statusFilter === "inactive" && s.active) return false;
      const b = batchMap.get(s.batch_id);
      if (classFilter && b?.className !== classFilter) return false;
      if (batchFilter && s.batch_id !== batchFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.student_id.toLowerCase().includes(q) ||
        (s.admission_number?.toLowerCase().includes(q) ?? false) ||
        s.guardian_name.toLowerCase().includes(q) ||
        (s.roll_number?.toLowerCase().includes(q) ?? false) ||
        (digits.length >= 2 &&
          (
            "91" +
            s.mobile +
            (s.alternate_mobile ?? "") +
            (s.whatsapp_mobile ?? "")
          ).includes(digits))
      );
    });
  }, [students, query, statusFilter, classFilter, batchFilter, batchMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedStudents = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const profileStudent = useMemo(
    () =>
      profileState
        ? students.find((s) => s.id === profileState.id) ?? null
        : null,
    [profileState, students],
  );

  const profileSiblings = useMemo(() => {
    if (!profileStudent) return [];
    const targetMobile = normalizeMobile(profileStudent.mobile);
    return students.filter(
      (s) =>
        s.id !== profileStudent.id &&
        normalizeMobile(s.mobile) === targetMobile,
    );
  }, [profileStudent, students]);

  const activeFilterCount =
    Number(Boolean(classFilter)) +
    Number(Boolean(batchFilter)) +
    Number(statusFilter !== "active");

  function resetFilters() {
    setQuery("");
    setClassFilter("");
    setBatchFilter("");
    setStatusFilter("active");
    setPage(1);
  }

  function handleSaveStudent(
    draft: StudentDraft,
    mode: "create" | "edit",
    targetId?: string,
  ): StudentRecord {
    const nowIso = new Date().toISOString();
    const today = todayInKolkata();
    if (mode === "edit" && targetId) {
      let updated!: StudentRecord;
      setStudents((prev) =>
        prev.map((s) => {
          if (s.id !== targetId) return s;
          updated = {
            ...s,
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
            photo_url: draft.photo_url || undefined,
            date_of_birth: draft.date_of_birth || undefined,
            gender: draft.gender || undefined,
            previous_school: draft.previous_school || undefined,
            address: draft.address || undefined,
            remarks: draft.remarks || undefined,
            updated_at: nowIso,
            history: [
              {
                id: "evt-" + crypto.randomUUID().slice(0, 6),
                date: today,
                action: "Updated",
                note: "Student details updated.",
                actor: PROTOTYPE_INSTITUTE.userName,
              },
              ...(s.history ?? []),
            ],
          };
          return updated;
        }),
      );
      showToast(`Updated ${draft.name}’s profile.`);
      return updated;
    }

    const { code, nextNumber } = nextStudentCode(students, lastNumber);
    const created: StudentRecord = {
      id: "proto-stu-" + crypto.randomUUID().slice(0, 8),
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
      photo_url: draft.photo_url || undefined,
      date_of_birth: draft.date_of_birth || undefined,
      gender: draft.gender || undefined,
      previous_school: draft.previous_school || undefined,
      address: draft.address || undefined,
      remarks: draft.remarks || undefined,
      created_at: nowIso,
      updated_at: nowIso,
      history: [
        {
          id: "evt-" + crypto.randomUUID().slice(0, 6),
          date: draft.admitted_on,
          action: "Admitted",
          note: `Enrolled in ${batchMap.get(draft.batch_id)?.label ?? "batch"}.`,
          actor: PROTOTYPE_INSTITUTE.userName,
        },
      ],
    };
    setStudents((prev) => [created, ...prev]);
    setLastNumber(nextNumber);
    setPage(1);
    showToast(`Added ${created.name} (${created.student_id}).`);
    return created;
  }

  function handleBulkImport(drafts: StudentDraft[]): number {
    const nowIso = new Date().toISOString();
    let seq = lastNumber;
    const pool: Pick<StudentRecord, "student_id">[] = [...students];
    const added: StudentRecord[] = [];
    for (const draft of drafts) {
      const next = nextStudentCode(pool, seq);
      seq = next.nextNumber;
      const rec: StudentRecord = {
        id: "proto-imp-" + crypto.randomUUID().slice(0, 8),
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
            id: "evt-" + crypto.randomUUID().slice(0, 6),
            date: draft.admitted_on,
            action: "Imported",
            note: `Imported via CSV preview into ${batchMap.get(draft.batch_id)?.label ?? "batch"}.`,
            actor: PROTOTYPE_INSTITUTE.userName,
          },
        ],
      };
      pool.push(rec);
      added.push(rec);
    }
    setStudents((prev) => [...added.reverse(), ...prev]);
    setLastNumber(seq);
    setPage(1);
    showToast(`Imported ${added.length} student${added.length === 1 ? "" : "s"}.`);
    return added.length;
  }

  function handleDeactivate(student: StudentRecord, date: string, reason: string) {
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
                  id: "evt-" + crypto.randomUUID().slice(0, 6),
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
  }

  function handleReactivate(student: StudentRecord) {
    if (role !== "admin") return;
    if (activeCount >= PROTOTYPE_PLAN.studentLimit) {
      showToast("Plan limit reached. Cannot reactivate right now.");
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
                  id: "evt-" + crypto.randomUUID().slice(0, 6),
                  date: today,
                  action: "Reactivated",
                  note: "Returned to active enrollment.",
                  actor: PROTOTYPE_INSTITUTE.userName,
                },
                ...(s.history ?? []),
              ],
            }
          : s,
      ),
    );
    showToast(`${student.name} reactivated.`);
  }

  function handleExportCsv() {
    if (!filtered.length) return;
    const csv = buildStudentsCsv(filtered, batchMap);
    const stamp = todayInKolkata();
    downloadCsv(`myfeedesk-students-${statusFilter}-${stamp}.csv`, csv);
    showToast(`Exported ${filtered.length} fictional record${filtered.length === 1 ? "" : "s"}.`);
  }

  const canAdmin = role === "admin";
  const atCapacity = seatsAvailable === 0;
  const moreWa = moreStudent ? effectiveWhatsAppNumber(moreStudent) : null;

  return (
    <StudentShell
      institute={PROTOTYPE_INSTITUTE}
      role={role}
      onRoleChange={(next) => {
        setRole(next);
        if (next === "accountant") {
          setImportOpen(false);
          setQuickDeactivate(null);
          if (admissionState?.mode === "edit") setAdmissionState(null);
        }
        showToast(
          `Viewing as ${next === "admin" ? "Institute Admin" : "Accountant (view & admit only)"}.`,
        );
      }}
    >
      {/* Page header */}
      <div className="sm-page-head">
        <div className="sm-page-title-block">
          <h1>Students</h1>
          <div className="sm-capacity">
            <span className="sm-capacity-text">
              <strong>
                {activeCount}/{PROTOTYPE_PLAN.studentLimit}
              </strong>{" "}
              active students ·{" "}
              <span
                className={
                  seatsAvailable === 0
                    ? "sm-seats-full"
                    : "sm-seats-left"
                }
              >
                {seatsAvailable === 0
                  ? "0 places available"
                  : `${seatsAvailable} ${seatsAvailable === 1 ? "place" : "places"} available`}
              </span>
              {inactiveCount > 0 && (
                <span className="sm-capacity-inactive">
                  {" "}
                  · {inactiveCount} inactive retained
                </span>
              )}
            </span>
            <div
              className={`sm-capacity-bar sm-capacity-bar--${capacityTone}`}
              role="progressbar"
              aria-label="Active student plan capacity"
              aria-valuenow={activeCount}
              aria-valuemin={0}
              aria-valuemax={PROTOTYPE_PLAN.studentLimit}
            >
              <span style={{ width: `${capacityPct}%` }} />
            </div>
          </div>
        </div>

        <div className="sm-head-actions">
          <button
            type="button"
            className="sm-btn sm-btn--secondary"
            aria-label="Export filtered students as CSV"
            title="Export CSV (respects current filters)"
            disabled={!filtered.length}
            onClick={handleExportCsv}
          >
            <Download size={16} />
            <span className="sm-btn-label-desktop">Export CSV</span>
          </button>
          {canAdmin && (
            <button
              type="button"
              className="sm-btn sm-btn--secondary"
              aria-label="Bulk import students"
              title="Bulk import students"
              onClick={(e) => {
                captureReturnPoint(e.currentTarget);
                setImportOpen(true);
              }}
            >
              <FileSpreadsheet size={16} />
              <span className="sm-btn-label-desktop">Bulk import</span>
            </button>
          )}
          <button
            type="button"
            className="sm-btn sm-btn--primary"
            disabled={atCapacity}
            title={
              atCapacity
                ? `Plan limit (${PROTOTYPE_PLAN.studentLimit} active students) reached`
                : "Add a new student"
            }
            onClick={(e) => {
              captureReturnPoint(e.currentTarget);
              setAdmissionState({ mode: "create" });
            }}
          >
            <Plus size={18} />
            <span>Add student</span>
          </button>
        </div>
      </div>

      {!canAdmin && (
        <div className="sm-role-banner" role="status">
          <ShieldCheck size={16} />
          <span>
            <strong>Accountant view:</strong> You can search, export, view
            profiles, print forms and admit new students. Editing, deactivation
            and bulk import require Institute Admin.
          </span>
        </div>
      )}

      {/* Main directory panel */}
      <section className="panel sm-directory-panel">
        <div className="sm-status-bar">
          <div
            className="sm-pill-tabs"
            role="tablist"
            aria-label="Enrollment status"
          >
            {(
              [
                ["active", "Active", activeCount],
                ["inactive", "Inactive", inactiveCount],
                ["all", "All", students.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={statusFilter === key}
                onClick={() => {
                  setStatusFilter(key);
                  setPage(1);
                }}
              >
                {label}
                <span className="sm-tab-count">{count}</span>
              </button>
            ))}
          </div>

          <span className="sm-id-note">
            Institute tag: <strong>{PROTOTYPE_INSTITUTE.codePrefix}</strong>
          </span>
        </div>

        {/* Search & filters */}
        <div className="sm-toolbar">
          <div className="sm-search-box">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search students"
              placeholder={
                narrowScreen ? "Search students" : "Search name, ID or mobile"
              }
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
            {query && (
              <button
                type="button"
                className="sm-icon-btn sm-search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>

          <div className="sm-desktop-filters">
            <select
              aria-label="Filter by class"
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setBatchFilter("");
                setPage(1);
              }}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by batch"
              value={batchFilter}
              onChange={(e) => {
                setBatchFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All batches</option>
              {visibleBatchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            {(query || activeFilterCount > 0) && (
              <button
                type="button"
                className="sm-text-btn"
                onClick={resetFilters}
              >
                <RotateCcw size={14} /> Reset
              </button>
            )}
          </div>

          <button
            type="button"
            className="sm-btn sm-btn--secondary sm-mobile-filter-btn"
            aria-label="Filters"
            onClick={() => setMobileFiltersOpen(true)}
          >
            <SlidersHorizontal size={16} />
            {activeFilterCount > 0 && (
              <span className="sm-filter-count">{activeFilterCount}</span>
            )}
          </button>
        </div>

        {/* Directory content */}
        {!pagedStudents.length ? (
          <div className="sm-empty">
            <Inbox size={32} aria-hidden="true" />
            <h3>
              {!students.length
                ? "No students yet"
                : statusFilter === "inactive" && !inactiveCount
                  ? "No inactive students"
                  : "No matching students"}
            </h3>
            <p>
              {!students.length
                ? "Add your first student using Quick Admission or import a CSV spreadsheet."
                : "Try searching by another name, ID or mobile number, or reset your active filters."}
            </p>
            <div className="sm-empty-actions">
              {(query || activeFilterCount > 0) && (
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={resetFilters}
                >
                  Reset filters
                </button>
              )}
              {!atCapacity && (
                <button
                  type="button"
                  className="sm-btn sm-btn--primary"
                  onClick={(e) => {
                    captureReturnPoint(e.currentTarget);
                    setAdmissionState({ mode: "create" });
                  }}
                >
                  <Plus size={16} /> Add student
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="sm-table-wrap">
              <table className="sm-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Student ID</th>
                    <th>Class / Batch</th>
                    <th>Guardian &amp; Mobile</th>
                    <th>
                      {statusFilter === "inactive" ? "Deactivated" : "Admitted"}
                    </th>
                    <th>Status</th>
                    <th className="sm-th-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedStudents.map((s) => {
                    const batch = batchMap.get(s.batch_id);
                    return (
                      <tr key={s.id} className={s.active ? "" : "is-inactive"}>
                        <td>
                          <button
                            type="button"
                            className="sm-row-student"
                            aria-label={`Open profile for ${s.name} (${s.student_id})`}
                            onClick={(e) => {
                              captureReturnPoint(e.currentTarget);
                              setProfileState({ id: s.id, section: "overview" });
                            }}
                          >
                            <StudentAvatar
                              name={s.name}
                              seed={s.student_id}
                              photoUrl={s.photo_url}
                            />
                            <span>
                              <strong>{s.name}</strong>
                              {(s.roll_number || s.admission_number) && (
                                <small>
                                  {s.roll_number
                                    ? `Roll ${s.roll_number}`
                                    : s.admission_number}
                                </small>
                              )}
                            </span>
                          </button>
                        </td>
                        <td className="sm-mono sm-id-cell">{s.student_id}</td>
                        <td>
                          <span className="sm-batch-name">{batch?.label}</span>
                          <small className="sm-batch-class">
                            {batch?.className}
                          </small>
                        </td>
                        <td>
                          <span className="sm-guardian-name">
                            {s.guardian_name}
                          </span>
                          <small className="sm-mono">
                            +91 {formatIndianMobile(s.mobile)}
                          </small>
                        </td>
                        <td className="sm-date-cell">
                          {s.active ? (
                            formatDateIN(s.admitted_on)
                          ) : (
                            <>
                              <span>{formatDateIN(s.deactivated_on)}</span>
                              <small className="sm-deact-reason">
                                {s.deactivation_reason || "Inactive"}
                              </small>
                            </>
                          )}
                        </td>
                        <td>
                          <span
                            className={
                              "sm-status-pill " +
                              (s.active
                                ? "sm-status-pill--active"
                                : "sm-status-pill--inactive")
                            }
                          >
                            {s.active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="sm-td-actions">
                          <div className="sm-row-actions">
                            <button
                              type="button"
                              className="sm-icon-btn"
                              aria-label={`View profile for ${s.name}`}
                              title="View profile"
                              onClick={(e) => {
                                captureReturnPoint(e.currentTarget);
                                setProfileState({
                                  id: s.id,
                                  section: "overview",
                                });
                              }}
                            >
                              <Eye size={17} />
                            </button>
                            {canAdmin && (
                              <button
                                type="button"
                                className="sm-icon-btn"
                                aria-label={`Edit ${s.name}`}
                                title="Edit student"
                                onClick={(e) => {
                                  captureReturnPoint(e.currentTarget);
                                  setAdmissionState({
                                    mode: "edit",
                                    student: s,
                                  });
                                }}
                              >
                                <Pencil size={16} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="sm-icon-btn"
                              aria-label={`Print admission form for ${s.name}`}
                              title="Print admission form"
                              onClick={(e) => {
                                captureReturnPoint(e.currentTarget);
                                setPrintStudent(s);
                              }}
                            >
                              <Printer size={16} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile cards: clean hierarchy — View profile | Edit | More */}
            <div className="sm-card-list">
              {pagedStudents.map((s) => {
                const batch = batchMap.get(s.batch_id);
                return (
                  <article
                    key={s.id}
                    className={
                      "sm-student-card" + (s.active ? "" : " is-inactive")
                    }
                  >
                    <button
                      type="button"
                      className="sm-card-main"
                      aria-label={`Open profile for ${s.name} (${s.student_id})`}
                      onClick={(e) => {
                        captureReturnPoint(e.currentTarget);
                        setProfileState({ id: s.id, section: "overview" });
                      }}
                    >
                      <StudentAvatar
                        name={s.name}
                        seed={s.student_id}
                        photoUrl={s.photo_url}
                        size="md"
                      />
                      <div className="sm-card-info">
                        <div className="sm-card-top">
                          <strong>{s.name}</strong>
                          <span
                            className={
                              "sm-status-pill " +
                              (s.active
                                ? "sm-status-pill--active"
                                : "sm-status-pill--inactive")
                            }
                          >
                            {s.active ? "Active" : "Inactive"}
                          </span>
                        </div>
                        <p className="sm-card-meta">
                          <span className="sm-mono">{s.student_id}</span> ·{" "}
                          {batch?.label}
                        </p>
                        <p className="sm-card-guardian">
                          {s.guardian_name} ·{" "}
                          <span className="sm-mono">
                            +91 {formatIndianMobile(s.mobile)}
                          </span>
                        </p>
                        {!s.active && (
                          <p className="sm-card-inactive-note">
                            Inactive since {formatDateIN(s.deactivated_on)} ·{" "}
                            {s.deactivation_reason || "Reason not recorded"}
                          </p>
                        )}
                      </div>
                    </button>
                    <div
                      className={
                        "sm-card-actions" +
                        (canAdmin ? "" : " sm-card-actions--two")
                      }
                    >
                      <button
                        type="button"
                        className="sm-card-action-btn"
                        onClick={(e) => {
                          captureReturnPoint(e.currentTarget);
                          setProfileState({ id: s.id, section: "overview" });
                        }}
                      >
                        <Eye size={15} /> View profile
                      </button>
                      {canAdmin && (
                        <button
                          type="button"
                          className="sm-card-action-btn"
                          onClick={(e) => {
                            captureReturnPoint(e.currentTarget);
                            setAdmissionState({ mode: "edit", student: s });
                          }}
                        >
                          <Pencil size={15} /> Edit
                        </button>
                      )}
                      <button
                        type="button"
                        className="sm-card-action-btn"
                        aria-haspopup="dialog"
                        aria-label={`More actions for ${s.name}`}
                        onClick={(e) => {
                          captureReturnPoint(e.currentTarget);
                          setMoreStudent(s);
                        }}
                      >
                        <EllipsisVertical size={15} /> More
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Pagination */}
            <div className="sm-pagination">
              <p>
                Showing{" "}
                <strong>
                  {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filtered.length)}
                </strong>{" "}
                of <strong>{filtered.length}</strong> students
              </p>
              <div className="sm-page-controls">
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary sm-btn--sm"
                  disabled={safePage <= 1}
                  aria-label="Previous page"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} /> Prev
                </button>
                <span className="sm-page-indicator">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary sm-btn--sm"
                  disabled={safePage >= totalPages}
                  aria-label="Next page"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Mobile Filters Sheet */}
      {mobileFiltersOpen && (
        <div
          className="sm-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileFiltersOpen(false);
          }}
        >
          <div
            className="sm-filter-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="filter-sheet-title"
          >
            <div className="sm-drawer-head">
              <h2 id="filter-sheet-title">Filter students</h2>
              <button
                type="button"
                className="sm-icon-btn"
                aria-label="Close filters"
                onClick={() => setMobileFiltersOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="sm-filter-sheet-body">
              <div className="sm-field">
                <label htmlFor="m-status">Enrollment status</label>
                <select
                  id="m-status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as StatusFilter);
                    setPage(1);
                  }}
                >
                  <option value="active">Active ({activeCount})</option>
                  <option value="inactive">Inactive ({inactiveCount})</option>
                  <option value="all">All ({students.length})</option>
                </select>
              </div>
              <div className="sm-field">
                <label htmlFor="m-class">Class</label>
                <select
                  id="m-class"
                  value={classFilter}
                  onChange={(e) => {
                    setClassFilter(e.target.value);
                    setBatchFilter("");
                    setPage(1);
                  }}
                >
                  <option value="">All classes</option>
                  {classes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm-field">
                <label htmlFor="m-batch">Batch</label>
                <select
                  id="m-batch"
                  value={batchFilter}
                  onChange={(e) => {
                    setBatchFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All batches</option>
                  {visibleBatchOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="sm-drawer-foot">
              <button
                type="button"
                className="sm-btn sm-btn--secondary"
                onClick={() => {
                  resetFilters();
                  setMobileFiltersOpen(false);
                }}
              >
                Reset
              </button>
              <button
                type="button"
                className="sm-btn sm-btn--primary"
                onClick={() => setMobileFiltersOpen(false)}
              >
                Show {filtered.length} student{filtered.length === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Student Card "More" Actions Sheet */}
      {moreStudent && (
        <div
          className="sm-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreStudent(null);
          }}
        >
          <div
            className="sm-filter-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Actions for ${moreStudent.name}`}
          >
            <div className="sm-drawer-head">
              <div className="sm-drawer-title-wrap">
                <h2>{moreStudent.name}</h2>
                <span className="sm-drawer-sub">
                  {moreStudent.student_id} ·{" "}
                  {batchMap.get(moreStudent.batch_id)?.label}
                </span>
              </div>
              <button
                type="button"
                className="sm-icon-btn"
                aria-label="Close actions"
                onClick={() => setMoreStudent(null)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="sm-more-sheet-list">
              <button
                type="button"
                onClick={() => {
                  const s = moreStudent;
                  setMoreStudent(null);
                  setPrintStudent(s);
                }}
              >
                <Printer size={18} /> Print admission form
              </button>
              <a
                href={`tel:+91${moreStudent.mobile}`}
                onClick={() => setMoreStudent(null)}
              >
                <Phone size={18} /> Call guardian (+91{" "}
                {formatIndianMobile(moreStudent.mobile)})
              </a>
              {moreWa && (
                <a
                  href={`https://wa.me/91${moreWa}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMoreStudent(null)}
                >
                  <MessageCircle size={18} /> WhatsApp guardian
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  const id = moreStudent.id;
                  setMoreStudent(null);
                  setProfileState({ id, section: "history" });
                }}
              >
                <History size={18} /> Enrollment history
              </button>
              {canAdmin && moreStudent.active && (
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => {
                    const s = moreStudent;
                    setMoreStudent(null);
                    setQuickReason(DEACTIVATION_REASONS[0]);
                    setQuickDate(todayInKolkata());
                    setQuickDeactivate(s);
                  }}
                >
                  <UserX size={18} /> Deactivate student
                </button>
              )}
              {canAdmin && !moreStudent.active && (
                <button
                  type="button"
                  disabled={atCapacity}
                  onClick={() => {
                    const s = moreStudent;
                    setMoreStudent(null);
                    handleReactivate(s);
                  }}
                >
                  <UserCheck size={18} /> Reactivate student
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Deactivation Modal (triggered from mobile card More menu) */}
      {quickDeactivate && (
        <div
          className="sm-overlay sm-overlay--center"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQuickDeactivate(null);
          }}
        >
          <div
            className="sm-confirm-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="quick-deact-title"
          >
            <h3 id="quick-deact-title">
              Deactivate {quickDeactivate.name}?
            </h3>
            <p>
              Record ({quickDeactivate.student_id}) is retained for history.
              Active seats drop from {activeCount} to {activeCount - 1} of{" "}
              {PROTOTYPE_PLAN.studentLimit}.
            </p>
            <div className="sm-field sm-confirm-field">
              <label htmlFor="q-reason">Reason</label>
              <select
                id="q-reason"
                value={quickReason}
                onChange={(e) => setQuickReason(e.target.value)}
              >
                {DEACTIVATION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm-field sm-confirm-field">
              <label htmlFor="q-date">Effective date</label>
              <input
                id="q-date"
                type="date"
                max={todayInKolkata()}
                value={quickDate}
                onChange={(e) => setQuickDate(e.target.value)}
              />
            </div>
            <div className="sm-confirm-actions">
              <button
                type="button"
                className="sm-btn sm-btn--secondary"
                onClick={() => setQuickDeactivate(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sm-btn sm-btn--danger"
                onClick={() => {
                  handleDeactivate(quickDeactivate, quickDate, quickReason);
                  setQuickDeactivate(null);
                }}
              >
                Deactivate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Smart Hybrid Admission / Edit Drawer */}
      {admissionState && (
        <AdmissionDrawer
          mode={admissionState.mode}
          student={
            admissionState.mode === "edit" ? admissionState.student : undefined
          }
          institutePrefix={PROTOTYPE_INSTITUTE.codePrefix}
          batches={PROTOTYPE_BATCHES}
          existingStudents={students}
          activeCount={activeCount}
          planLimit={PROTOTYPE_PLAN.studentLimit}
          onSave={handleSaveStudent}
          onClose={() => {
            setAdmissionState(null);
            restoreReturnPoint();
          }}
        />
      )}

      {/* Individual Student Profile */}
      {profileStudent && (
        <StudentProfile
          student={profileStudent}
          batch={batchMap.get(profileStudent.batch_id)}
          siblings={profileSiblings}
          institutePrefix={PROTOTYPE_INSTITUTE.codePrefix}
          role={role}
          activeCount={activeCount}
          planLimit={PROTOTYPE_PLAN.studentLimit}
          initialSection={profileState?.section ?? "overview"}
          suspended={Boolean(printStudent)}
          onEdit={(s) => {
            setProfileState(null);
            setAdmissionState({ mode: "edit", student: s });
          }}
          onDeactivate={handleDeactivate}
          onReactivate={handleReactivate}
          onPrint={(s) => setPrintStudent(s)}
          onSelectStudent={(s) =>
            setProfileState({ id: s.id, section: "overview" })
          }
          onClose={() => {
            setProfileState(null);
            restoreReturnPoint();
          }}
        />
      )}

      {/* Bulk CSV Import Preview */}
      {importOpen && canAdmin && (
        <BulkImportDialog
          batches={PROTOTYPE_BATCHES}
          existingStudents={students}
          activeCount={activeCount}
          planLimit={PROTOTYPE_PLAN.studentLimit}
          onImport={handleBulkImport}
          onClose={() => {
            setImportOpen(false);
            restoreReturnPoint();
          }}
        />
      )}

      {/* Printable A4 Admission Form */}
      {printStudent && (
        <AdmissionPrintView
          institute={PROTOTYPE_INSTITUTE}
          student={printStudent}
          batch={batchMap.get(printStudent.batch_id)}
          onClose={() => setPrintStudent(null)}
        />
      )}

      {toast && (
        <div className="sm-toast" role="status" aria-live="polite">
          <CheckCircle2 size={17} />
          <span>{toast}</span>
        </div>
      )}
    </StudentShell>
  );
}
