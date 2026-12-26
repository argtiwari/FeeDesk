"use client";
import { useDialogFocus } from "./dialog-focus";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import {
  checkAdmissionCapacity,
  formatBatchSchedule,
  formatPaiseINR,
  formatSessionRange,
  getBatchFeeSource,
  getBatchOccupancy,
  getEffectiveBatchFee,
  type BatchRecord,
  type ClassProgram,
} from "@/lib/classes-types";
import { PROTOTYPE_INSTITUTE } from "@/lib/student-prototype";
import { normalizeMobile, type StudentRecord } from "@/lib/student-types";
import { usePrototypeStore } from "@/components/prototype/prototype-store";
import { StudentShell } from "@/components/students/student-shell";
import { AdmissionDrawer } from "@/components/students/admission-drawer";
import { StudentProfile } from "@/components/students/student-profile";
import { AdmissionPrintView } from "@/components/students/admission-print";
import { ClassDrawer } from "./class-drawer";
import { BatchDrawer } from "./batch-drawer";
import { BatchRosterDrawer } from "./batch-roster";
import { TransferDialog } from "./transfer-dialog";

type StatusView = "active" | "archived" | "all";

export function ClassesWorkspace() {
  const store = usePrototypeStore();
  const canAdmin = store.role === "admin";

  const [sessionId, setSessionId] = useState(
    () =>
      store.sessions.find((s) => s.status === "active")?.id ??
      store.sessions[0]?.id ??
      "",
  );
  const [statusView, setStatusView] = useState<StatusView>("active");
  const [query, setQuery] = useState("");
  const [narrowScreen, setNarrowScreen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 360px)");
    const sync = () => setNarrowScreen(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    "cls-senior": true,
    "cls-junior": true,
  });

  const [classDrawer, setClassDrawer] = useState<
    { mode: "create" } | { mode: "edit"; cls: ClassProgram } | null
  >(null);
  const [batchDrawer, setBatchDrawer] = useState<
    | { mode: "create"; classId: string }
    | { mode: "edit"; batch: BatchRecord }
    | null
  >(null);
  const [rosterBatchId, setRosterBatchId] = useState<string | null>(null);
  const [transferStudentObj, setTransferStudentObj] =
    useState<StudentRecord | null>(null);
  const [admissionPreset, setAdmissionPreset] = useState<{
    classId: string;
    batchId: string;
  } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [printStudent, setPrintStudent] = useState<StudentRecord | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState<
    | { kind: "class"; target: ClassProgram; activeCount: number }
    | { kind: "batch"; target: BatchRecord; activeCount: number }
    | null
  >(null);

  const selectedSession = store.sessionMap.get(sessionId);
  const archiveRef = useDialogFocus(Boolean(archiveConfirm));
  const sessionClasses = useMemo(
    () => store.classes.filter((c) => c.session_id === sessionId),
    [store.classes, sessionId],
  );
  const sessionBatches = useMemo(
    () => store.batches.filter((b) => b.session_id === sessionId),
    [store.batches, sessionId],
  );

  // KPI metrics for selected session + institute-wide plan capacity
  const kpis = useMemo(() => {
    const activeClasses = sessionClasses.filter(
      (c) => c.status === "active",
    ).length;
    const activeBatches = sessionBatches.filter((b) => b.status === "active");
    const enrolled = activeBatches.reduce(
      (sum, b) => sum + getBatchOccupancy(b, store.students).activeCount,
      0,
    );
    const unlimitedCount = activeBatches.filter(
      (b) => b.capacity === undefined,
    ).length;
    const limitedOpenSeats = activeBatches.reduce((sum, b) => {
      const occ = getBatchOccupancy(b, store.students);
      return sum + (occ.seatsLeft ?? 0);
    }, 0);
    const hasArchivedInActive = sessionClasses.some(
      (c) =>
        c.status === "active" &&
        sessionBatches.some(
          (b) => b.class_id === c.id && b.status === "archived",
        ),
    );
    return {
      activeClasses,
      activeBatchCount: activeBatches.length,
      enrolled,
      limitedOpenSeats,
      unlimitedCount,
      openSeatsLabel:
        unlimitedCount > 0 ? `${limitedOpenSeats}+` : String(limitedOpenSeats),
      openSeatsDetail:
        unlimitedCount > 0
          ? `${limitedOpenSeats} capped + ${unlimitedCount} unlimited`
          : "Across capped batches",
      hasArchivedInActive,
    };
  }, [sessionClasses, sessionBatches, store.students]);

  const filteredClasses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessionClasses.filter((c) => {
      if (statusView === "active" && c.status !== "active") return false;
      if (statusView === "archived" && c.status !== "archived") return false;
      if (!q) return true;
      const matchesClass =
        c.name.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false);
      const matchesBatch = sessionBatches.some(
        (b) => b.class_id === c.id && b.name.toLowerCase().includes(q),
      );
      return matchesClass || matchesBatch;
    });
  }, [sessionClasses, sessionBatches, statusView, query]);

  const rosterBatch = rosterBatchId
    ? (store.batches.find((b) => b.id === rosterBatchId) ?? null)
    : null;
  const profileStudent = profileId
    ? (store.students.find((s) => s.id === profileId) ?? null)
    : null;
  const profileSiblings = useMemo(() => {
    if (!profileStudent) return [];
    const targetMobile = normalizeMobile(profileStudent.mobile);
    return store.students.filter(
      (s) =>
        s.id !== profileStudent.id &&
        normalizeMobile(s.mobile) === targetMobile,
    );
  }, [profileStudent, store.students]);

  const planSeatsLeft = Math.max(0, store.planLimit - store.activeStudentCount);
  const planAtCapacity = planSeatsLeft === 0;
  const profileReactivationBlock = useMemo(() => {
    if (!profileStudent || profileStudent.active) return undefined;
    const b = store.batches.find((x) => x.id === profileStudent.batch_id);
    const c = b ? store.classMap.get(b.class_id) : undefined;
    const s = b ? store.sessionMap.get(b.session_id) : undefined;
    const res = checkAdmissionCapacity(
      b,
      c,
      s,
      store.students,
      store.activeStudentCount,
      store.planLimit,
    );
    return res.ok ? undefined : res.reason;
  }, [
    profileStudent,
    store.batches,
    store.classMap,
    store.sessionMap,
    store.students,
    store.activeStudentCount,
    store.planLimit,
  ]);

  function requestArchiveClass(cls: ClassProgram) {
    const childBatches = store.batches.filter((b) => b.class_id === cls.id);
    const activeCount = childBatches.reduce(
      (sum, b) => sum + getBatchOccupancy(b, store.students).activeCount,
      0,
    );
    setArchiveConfirm({ kind: "class", target: cls, activeCount });
  }

  function requestArchiveBatch(batch: BatchRecord) {
    const activeCount = getBatchOccupancy(batch, store.students).activeCount;
    setArchiveConfirm({ kind: "batch", target: batch, activeCount });
  }

  return (
    <StudentShell
      activeSection="classes"
      institute={PROTOTYPE_INSTITUTE}
      role={store.role}
      onRoleChange={(next) => {
        store.setRole(next);
        if (next === "accountant") {
          setClassDrawer(null);
          setBatchDrawer(null);
          setTransferStudentObj(null);
          setArchiveConfirm(null);
        }
      }}
    >
      {/* Header */}
      <div className="sm-page-head cb-page-head">
        <div className="sm-page-title-block">
          <h1>Classes &amp; Batches</h1>
          <p className="cb-subtitle">
            <span className="cb-subtitle-full">
              Organise programs, optional schedules and seat limits. Every
              active student belongs to one batch.
            </span>
            <span className="cb-subtitle-short">
              Programs, schedules &amp; seat limits.
            </span>
          </p>
        </div>

        <div className="sm-head-actions">
          {canAdmin && (
            <button
              type="button"
              className="sm-btn sm-btn--primary cb-add-class-btn"
              disabled={selectedSession?.status === "archived"}
              title={
                selectedSession?.status === "archived"
                  ? "Cannot create classes inside an archived session"
                  : undefined
              }
              onClick={() => setClassDrawer({ mode: "create" })}
            >
              <Plus size={17} />
              <span>Add class</span>
            </button>
          )}
        </div>
      </div>

      {!canAdmin && (
        <div className="sm-role-banner" role="status">
          <ShieldCheck size={16} />
          <span>
            <strong>Accountant view:</strong> You can browse classes, view batch
            rosters and admit students into eligible active batches. Editing,
            archiving and transfers require Institute Admin.
          </span>
        </div>
      )}

      {/* Session selector bar */}
      <section className="panel cb-session-bar">
        <div className="cb-session-left">
          <div className="cb-session-label-row">
            <CalendarDays size={17} aria-hidden="true" />
            <label htmlFor="session-select">Academic session</label>
            {selectedSession && (
              <span
                className={`sm-status-pill ${
                  selectedSession.status === "active"
                    ? "sm-status-pill--active"
                    : "sm-status-pill--inactive"
                }`}
              >
                {selectedSession.kind === "ongoing"
                  ? "Rolling enrollment"
                  : selectedSession.status === "active"
                    ? "Active"
                    : "Archived"}
              </span>
            )}
          </div>
          <select
            id="session-select"
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
          >
            {store.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <p className="cb-session-meta">{formatSessionRange(selectedSession)}</p>
      </section>

      {/* KPI summary cards — institute plan seats vs session batch seats */}
      <div className="cb-kpis">
        <div className="panel cb-kpi">
          <span className="cb-kpi-icon tone0">
            <Layers size={18} />
          </span>
          <div>
            <small>Classes / batches</small>
            <strong>
              {kpis.activeClasses} / {kpis.activeBatchCount}
            </strong>
            <span className="cb-kpi-sub">Active in session</span>
          </div>
        </div>
        <div className="panel cb-kpi">
          <span className="cb-kpi-icon tone1">
            <Users size={18} />
          </span>
          <div>
            <small>Session enrolled</small>
            <strong>{kpis.enrolled}</strong>
            <span className="cb-kpi-sub">
              In {selectedSession?.name ?? "session"}
            </span>
          </div>
        </div>
        <div
          className="panel cb-kpi"
          title="Institute-wide active student allowance across all academic sessions"
        >
          <span className="cb-kpi-icon tone2">
            <ShieldCheck size={18} />
          </span>
          <div>
            <small>Institute plan</small>
            <strong>
              {store.activeStudentCount} / {store.planLimit}
            </strong>
            <span className="cb-kpi-sub">
              {planSeatsLeft} plan {planSeatsLeft === 1 ? "seat" : "seats"} left
            </span>
          </div>
        </div>
        <div
          className="panel cb-kpi"
          title={
            kpis.unlimitedCount > 0
              ? `${kpis.limitedOpenSeats} seats left across capped batches, plus ${kpis.unlimitedCount} batch${kpis.unlimitedCount === 1 ? "" : "es"} with no seat cap. Total admissions still respect the institute plan limit.`
              : "Remaining seats across capped active batches in this session."
          }
        >
          <span className="cb-kpi-icon tone4">
            <Plus size={18} />
          </span>
          <div>
            <small>Open batch seats</small>
            <strong>{kpis.openSeatsLabel}</strong>
            <span className="cb-kpi-sub">{kpis.openSeatsDetail}</span>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="panel cb-controls">
        <div className="sm-pill-tabs" role="tablist" aria-label="Class status">
          {(
            [
              [
                "active",
                "Active",
                sessionClasses.filter((c) => c.status === "active").length,
              ],
              [
                "archived",
                "Archived",
                sessionClasses.filter((c) => c.status === "archived").length,
              ],
              ["all", "All", sessionClasses.length],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusView === key}
              onClick={() => setStatusView(key)}
            >
              {label}
              <span className="sm-tab-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="sm-search-box cb-search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search classes or batches"
            placeholder={
              narrowScreen ? "Search classes" : "Search classes or batches"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="sm-icon-btn sm-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={15} />
            </button>
          )}
        </div>
        {statusView === "active" && kpis.hasArchivedInActive && (
          <p className="cb-filter-note">
            Archived batches stay visible inside active classes for history.
          </p>
        )}
      </div>

      {/* Class Cards List */}
      {!filteredClasses.length ? (
        <section className="panel sm-empty">
          <Layers size={30} aria-hidden="true" />
          <h3>
            {sessionClasses.length === 0
              ? "No classes in this session yet"
              : "No matching classes"}
          </h3>
          <p>
            {sessionClasses.length === 0
              ? "Create your first class — a default batch is added automatically so you can admit students straight away."
              : "Adjust your search or switch the Active / Archived tab."}
          </p>
          {canAdmin && selectedSession?.status !== "archived" && (
            <button
              type="button"
              className="sm-btn sm-btn--primary"
              onClick={() => setClassDrawer({ mode: "create" })}
            >
              <Plus size={16} /> Add class
            </button>
          )}
        </section>
      ) : (
        <div className="cb-class-list">
          {filteredClasses.map((cls) => {
            const clsBatches = sessionBatches.filter(
              (b) => b.class_id === cls.id,
            );
            const activeBatches = clsBatches.filter(
              (b) => b.status === "active",
            );
            const activeStudents = clsBatches.reduce(
              (sum, b) =>
                sum + getBatchOccupancy(b, store.students).activeCount,
              0,
            );
            const isOpen = expanded[cls.id] ?? true;

            return (
              <article
                key={cls.id}
                className={
                  "panel cb-class-card" +
                  (cls.status === "archived" ? " is-archived" : "")
                }
              >
                <div className="cb-class-head">
                  <button
                    type="button"
                    className="cb-class-toggle"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setExpanded((p) => ({ ...p, [cls.id]: !isOpen }))
                    }
                  >
                    {isOpen ? (
                      <ChevronDown size={18} />
                    ) : (
                      <ChevronRight size={18} />
                    )}
                    <div>
                      <div className="cb-class-title-row">
                        <h2>{cls.name}</h2>
                        <span
                          className={`sm-status-pill ${
                            cls.status === "active"
                              ? "sm-status-pill--active"
                              : "sm-status-pill--inactive"
                          }`}
                        >
                          {cls.status === "active" ? "Active" : "Archived"}
                        </span>
                        {cls.monthly_fee_paise !== undefined && (
                          <span
                            className="cb-fee-pill"
                            title="Simulated preview — no invoices generated"
                          >
                            {formatPaiseINR(cls.monthly_fee_paise)}/mo · preview
                          </span>
                        )}
                      </div>
                      {cls.description && (
                        <p className="cb-class-desc">{cls.description}</p>
                      )}
                      <p className="cb-class-stats">
                        <span>
                          <strong>{activeStudents}</strong> active student
                          {activeStudents === 1 ? "" : "s"}
                        </span>
                        ·
                        <span>
                          <strong>{activeBatches.length}</strong> active batch
                          {activeBatches.length === 1 ? "" : "es"}
                          {clsBatches.length > activeBatches.length
                            ? ` (${clsBatches.length - activeBatches.length} archived)`
                            : ""}
                        </span>
                      </p>
                    </div>
                  </button>

                  {canAdmin && selectedSession?.status !== "archived" && (
                    <div className="cb-class-actions">
                      {cls.status === "active" && (
                        <button
                          type="button"
                          className="sm-btn sm-btn--secondary sm-btn--sm"
                          onClick={() =>
                            setBatchDrawer({ mode: "create", classId: cls.id })
                          }
                        >
                          <Plus size={14} /> Add batch
                        </button>
                      )}
                      <button
                        type="button"
                        className="sm-icon-btn"
                        aria-label={`Edit ${cls.name}`}
                        title="Edit class"
                        onClick={() => setClassDrawer({ mode: "edit", cls })}
                      >
                        <Pencil size={16} />
                      </button>
                      {cls.status === "active" ? (
                        <button
                          type="button"
                          className="sm-icon-btn"
                          aria-label={`Archive ${cls.name}`}
                          title="Archive class"
                          onClick={() => requestArchiveClass(cls)}
                        >
                          <Archive size={16} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="sm-btn sm-btn--secondary sm-btn--sm"
                          onClick={() => store.restoreClass(cls.id)}
                        >
                          <RotateCcw size={14} /> Restore
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isOpen && (
                  <div className="cb-batch-grid">
                    {!clsBatches.length ? (
                      <div className="cb-no-batches">
                        No batches configured yet.
                        {canAdmin &&
                          selectedSession?.status !== "archived" &&
                          cls.status === "active" && (
                            <button
                              type="button"
                              className="sm-text-btn"
                              onClick={() =>
                                setBatchDrawer({
                                  mode: "create",
                                  classId: cls.id,
                                })
                              }
                            >
                              + Add first batch
                            </button>
                          )}
                      </div>
                    ) : (
                      clsBatches.map((batch) => {
                        const occ = getBatchOccupancy(batch, store.students);
                        const fee = getEffectiveBatchFee(batch, cls);
                        const feeSource = getBatchFeeSource(batch, cls);
                        const isClosed =
                          selectedSession?.status === "archived" ||
                          cls.status === "archived" ||
                          batch.status === "archived";
                        const canAdmitHere =
                          !isClosed && !occ.isFull && !planAtCapacity;

                        return (
                          <div
                            key={batch.id}
                            className={
                              "cb-batch-card" +
                              (batch.status === "archived"
                                ? " is-archived"
                                : "")
                            }
                          >
                            <div className="cb-batch-top">
                              <div>
                                <div className="cb-batch-name-row">
                                  <strong>{batch.name}</strong>
                                  {batch.is_default && (
                                    <span className="cb-default-tag">
                                      Default
                                    </span>
                                  )}
                                  {batch.status === "archived" && (
                                    <span className="sm-status-pill sm-status-pill--inactive">
                                      Archived
                                    </span>
                                  )}
                                </div>
                                <p className="cb-batch-schedule">
                                  <Clock size={13} aria-hidden="true" />
                                  {formatBatchSchedule(batch)}
                                </p>
                              </div>

                              {fee !== undefined && (
                                <div
                                  className="cb-batch-fee-wrap"
                                  title="Preview only — does not generate invoices"
                                >
                                  <span className="cb-batch-fee">
                                    {formatPaiseINR(fee)}/mo
                                  </span>
                                  <small className="cb-fee-source">
                                    {feeSource === "override"
                                      ? "Override"
                                      : "Class default"}
                                  </small>
                                </div>
                              )}
                            </div>

                            {/* Capacity meter */}
                            <div className="cb-occupancy">
                              <div className="cb-occ-text">
                                <span>
                                  <strong>{occ.activeCount}</strong>
                                  {occ.capacity !== undefined
                                    ? ` / ${occ.capacity} enrolled`
                                    : " enrolled (No limit)"}
                                </span>
                                {isClosed ? (
                                  <span className="cb-inline-inactive">
                                    Admissions closed
                                  </span>
                                ) : (
                                  occ.seatsLeft !== null && (
                                    <span
                                      className={
                                        occ.isFull
                                          ? "sm-seats-full"
                                          : "sm-seats-left"
                                      }
                                    >
                                      {occ.isFull
                                        ? "Full"
                                        : `${occ.seatsLeft} seat${occ.seatsLeft === 1 ? "" : "s"} left`}
                                    </span>
                                  )
                                )}
                              </div>
                              {occ.pct !== null && (
                                <div
                                  className={`sm-capacity-bar cb-cap-bar ${
                                    occ.isFull
                                      ? "sm-capacity-bar--danger"
                                      : occ.pct >= 80
                                        ? "sm-capacity-bar--warning"
                                        : "sm-capacity-bar--ok"
                                  }`}
                                >
                                  <span style={{ width: `${occ.pct}%` }} />
                                </div>
                              )}
                            </div>

                            <div className="cb-batch-actions">
                              <button
                                type="button"
                                className="sm-btn sm-btn--secondary sm-btn--sm"
                                onClick={() => setRosterBatchId(batch.id)}
                              >
                                <Users size={14} /> View students
                              </button>
                              <button
                                type="button"
                                className="sm-btn sm-btn--primary sm-btn--sm"
                                disabled={!canAdmitHere}
                                title={
                                  isClosed
                                    ? "Admissions closed for archived batch, class, or session"
                                    : occ.isFull
                                      ? "Batch is full"
                                      : planAtCapacity
                                        ? "Institute plan student limit reached"
                                        : "Admit student directly into this batch"
                                }
                                onClick={() =>
                                  setAdmissionPreset({
                                    classId: cls.id,
                                    batchId: batch.id,
                                  })
                                }
                              >
                                <Plus size={14} /> Admit
                              </button>
                              {canAdmin &&
                                selectedSession?.status !== "archived" &&
                                cls.status === "active" && (
                                  <div className="cb-batch-admin-icons">
                                    <button
                                      type="button"
                                      className="sm-icon-btn"
                                      aria-label={`Edit batch ${batch.name}`}
                                      title="Edit batch"
                                      onClick={() =>
                                        setBatchDrawer({ mode: "edit", batch })
                                      }
                                    >
                                      <Pencil size={15} />
                                    </button>
                                    {batch.status === "active" ? (
                                      <button
                                        type="button"
                                        className="sm-icon-btn"
                                        aria-label={`Archive batch ${batch.name}`}
                                        title="Archive batch"
                                        onClick={() =>
                                          requestArchiveBatch(batch)
                                        }
                                      >
                                        <Archive size={15} />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="sm-icon-btn"
                                        aria-label={`Restore batch ${batch.name}`}
                                        title="Restore batch"
                                        onClick={() =>
                                          store.restoreBatch(batch.id)
                                        }
                                      >
                                        <RotateCcw size={15} />
                                      </button>
                                    )}
                                  </div>
                                )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Drawers & Dialogs */}
      {classDrawer && (
        <ClassDrawer
          mode={classDrawer.mode}
          cls={classDrawer.mode === "edit" ? classDrawer.cls : undefined}
          sessions={store.sessions}
          defaultSessionId={sessionId}
          existingClasses={store.classes}
          onSave={store.saveClass}
          onClose={() => setClassDrawer(null)}
        />
      )}

      {batchDrawer && (
        <BatchDrawer
          mode={batchDrawer.mode}
          batch={batchDrawer.mode === "edit" ? batchDrawer.batch : undefined}
          defaultClassId={
            batchDrawer.mode === "create"
              ? batchDrawer.classId
              : batchDrawer.batch.class_id
          }
          classes={store.classes}
          existingBatches={store.batches}
          students={store.students}
          onSave={store.saveBatch}
          onClose={() => setBatchDrawer(null)}
        />
      )}

      {rosterBatch && (
        <BatchRosterDrawer
          batch={rosterBatch}
          parentClass={store.classMap.get(rosterBatch.class_id)}
          parentSession={store.sessionMap.get(rosterBatch.session_id)}
          students={store.students}
          role={store.role}
          planAtCapacity={planAtCapacity}
          suspended={Boolean(
            transferStudentObj ||
            profileStudent ||
            admissionPreset ||
            printStudent,
          )}
          onAdmitHere={() =>
            setAdmissionPreset({
              classId: rosterBatch.class_id,
              batchId: rosterBatch.id,
            })
          }
          onSelectStudent={(s) => setProfileId(s.id)}
          onTransferStudent={(s) => setTransferStudentObj(s)}
          onClose={() => setRosterBatchId(null)}
        />
      )}

      {admissionPreset && (
        <AdmissionDrawer
          mode="create"
          institutePrefix={PROTOTYPE_INSTITUTE.codePrefix}
          batches={store.batchOptions}
          classRecords={store.classes}
          batchRecords={store.batches}
          sessionRecords={store.sessions}
          initialClassId={admissionPreset.classId}
          initialBatchId={admissionPreset.batchId}
          existingStudents={store.students}
          activeCount={store.activeStudentCount}
          planLimit={store.planLimit}
          onSave={store.saveStudent}
          onClose={() => setAdmissionPreset(null)}
        />
      )}

      {profileStudent && (
        <StudentProfile
          student={profileStudent}
          batch={store.batchMap.get(profileStudent.batch_id)}
          siblings={profileSiblings}
          institutePrefix={PROTOTYPE_INSTITUTE.codePrefix}
          role={store.role}
          activeCount={store.activeStudentCount}
          planLimit={store.planLimit}
          reactivationBlockReason={profileReactivationBlock}
          suspended={Boolean(printStudent || transferStudentObj)}
          onEdit={() => {
            setProfileId(null);
            store.showToast("Open Students to edit full profile details.");
          }}
          onDeactivate={store.deactivateStudent}
          onReactivate={store.reactivateStudent}
          onTransfer={(s) => setTransferStudentObj(s)}
          onPrint={(s) => setPrintStudent(s)}
          onSelectStudent={(s) => setProfileId(s.id)}
          onClose={() => setProfileId(null)}
        />
      )}

      {transferStudentObj && (
        <TransferDialog
          student={transferStudentObj}
          classes={store.classes}
          batches={store.batches}
          sessions={store.sessions}
          students={store.students}
          onConfirm={store.transferStudent}
          onClose={() => setTransferStudentObj(null)}
        />
      )}

      {printStudent && (
        <AdmissionPrintView
          institute={PROTOTYPE_INSTITUTE}
          student={printStudent}
          batch={store.batchMap.get(printStudent.batch_id)}
          onClose={() => setPrintStudent(null)}
        />
      )}

      {/* Safe Archive Guard Dialog — never silently deactivates active students */}
      {archiveConfirm && (
        <div
          className="sm-overlay sm-overlay--center"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setArchiveConfirm(null);
          }}
        >
          <div
            className="sm-confirm-card"
            role="alertdialog"
            ref={archiveRef}
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") setArchiveConfirm(null);
            }}
            aria-modal="true"
            aria-labelledby="archive-title"
          >
            <h3 id="archive-title">
              {archiveConfirm.activeCount > 0
                ? `Cannot archive “${archiveConfirm.target.name}” yet`
                : `Archive “${archiveConfirm.target.name}”?`}
            </h3>
            {archiveConfirm.activeCount > 0 ? (
              <>
                <div className="sm-banner sm-banner--warning cb-warn-gap">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>
                      {archiveConfirm.activeCount} active student
                      {archiveConfirm.activeCount === 1 ? " is" : "s are"} still
                      enrolled
                    </strong>
                    <p>
                      MyFeeDesk never silently deactivates students. Transfer
                      active students to another batch first before archiving.
                    </p>
                  </div>
                </div>
                <div className="sm-confirm-actions">
                  <button
                    type="button"
                    className="sm-btn sm-btn--secondary"
                    onClick={() => setArchiveConfirm(null)}
                  >
                    Close
                  </button>
                  {archiveConfirm.kind === "batch" && (
                    <button
                      type="button"
                      className="sm-btn sm-btn--primary"
                      onClick={() => {
                        setRosterBatchId(archiveConfirm.target.id);
                        setArchiveConfirm(null);
                      }}
                    >
                      View enrolled students
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p>
                  {archiveConfirm.kind === "class"
                    ? "Archived classes and their batches cannot accept new admissions. You can restore this class anytime."
                    : "Archived batches cannot accept new admissions or transfers. Historical records stay intact and you can restore it anytime."}
                </p>
                <div className="sm-confirm-actions">
                  <button
                    type="button"
                    className="sm-btn sm-btn--secondary"
                    onClick={() => setArchiveConfirm(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="sm-btn sm-btn--danger"
                    onClick={() => {
                      if (archiveConfirm.kind === "class") {
                        store.archiveClass(archiveConfirm.target.id);
                      } else {
                        store.archiveBatch(archiveConfirm.target.id);
                      }
                      setArchiveConfirm(null);
                    }}
                  >
                    Archive {archiveConfirm.kind}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {store.toast && (
        <div className="sm-toast" role="status" aria-live="polite">
          <CheckCircle2 size={17} />
          <span>{store.toast}</span>
        </div>
      )}
    </StudentShell>
  );
}
