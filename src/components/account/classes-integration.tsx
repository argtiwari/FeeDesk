"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  CalendarDays,
  CheckCircle2,
  Clock,
  Info,
  Layers,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { browserClient } from "@/lib/supabase";
import {
  deriveSessionState,
  fetchBatchStudentCount,
  fetchClassesWorkspace,
  formatDbTime,
  isTermWritable,
  mapClassesDbError,
  rpcCreateBatch,
  rpcCreateClass,
  rpcCreateSession,
  rpcSetBatchStatus,
  rpcSetClassStatus,
  rpcSetSessionStatus,
  rpcUpdateBatch,
  rpcUpdateClass,
  rpcUpdateSession,
  type ClassesError,
  type ClassesWorkspaceData,
  type DbBatch,
  type DbClass,
  type DbSession,
} from "@/lib/classes-api";
import {
  WEEKDAYS,
  formatBatchSchedule,
  formatPaiseINR,
  formatReadableDate,
  paiseToRupeesInput,
  parseRupeesToPaise,
  type Weekday,
} from "@/lib/classes-types";
import { todayInKolkata } from "@/lib/student-types";
import "./classes-integration.css";

type InstituteContext = {
  id: string;
  name: string;
  admin: boolean;
};

type SessionModalState =
  { mode: "create" } | { mode: "edit"; session: DbSession };

type ClassModalState =
  { mode: "create"; defaultSessionId: string } | { mode: "edit"; cls: DbClass };

type BatchModalState =
  | { mode: "create"; cls: DbClass }
  | { mode: "edit"; cls: DbClass; batch: DbBatch };

type ConfirmState = {
  kind: "session" | "class" | "batch";
  id: string;
  name: string;
  nextStatus: "active" | "archived";
  detail: string;
};

function formatDbSessionRange(session: DbSession): string {
  if (session.kind === "ongoing") return "Year-round rolling enrollment";
  if (session.starts_on && session.ends_on) {
    return `${formatReadableDate(session.starts_on)} – ${formatReadableDate(session.ends_on)}`;
  }
  return "Dated session";
}

function sessionBadge(
  session: DbSession,
  today: string,
): { label: string; tone: string } {
  const state = deriveSessionState(session, today);
  if (state === "archived")
    return { label: "Archived", tone: "ci-badge--muted" };
  if (state === "upcoming")
    return { label: "Upcoming", tone: "ci-badge--warn" };
  if (state === "ended") return { label: "Ended", tone: "ci-badge--muted" };
  return { label: "Active", tone: "ci-badge--ok" };
}

export default function RealClassesWorkspace({
  institute,
  onBackToDashboard,
}: {
  institute: InstituteContext;
  onBackToDashboard: () => void;
}) {
  const [data, setData] = useState<ClassesWorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [slow, setSlow] = useState(false);
  const [loadError, setLoadError] = useState<ClassesError | null>(null);

  const [sessionFilter, setSessionFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "archived">(
    "active",
  );
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const [sessionModal, setSessionModal] = useState<SessionModalState | null>(
    null,
  );
  const [classModal, setClassModal] = useState<ClassModalState | null>(null);
  const [batchModal, setBatchModal] = useState<BatchModalState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // Track whether first-time setup just finished so step 4 stays visible after DB refresh.
  const [wizardDone, setWizardDone] = useState<{
    session: DbSession;
    cls: DbClass;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const today = useMemo(() => todayInKolkata(), []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const loadWorkspaceData = useCallback(
    async (opts?: { silent?: boolean; initial?: boolean }) => {
      const db = browserClient();
      if (!db) {
        setLoadError({
          kind: "unknown",
          message: "Database client is not configured for this environment.",
        });
        setLoading(false);
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const reqId = ++requestIdRef.current;

      if (!opts?.initial) {
        if (opts?.silent) setRefreshing(true);
        else setLoading(true);
        setLoadError(null);
        setSlow(false);
      }

      const slowTimer = window.setTimeout(() => {
        if (!ctrl.signal.aborted && requestIdRef.current === reqId) {
          setSlow(true);
        }
      }, 4000);

      try {
        const result = await fetchClassesWorkspace(
          db,
          institute.id,
          ctrl.signal,
        );
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
        setData(result);
        setSessionFilter((prev) =>
          prev === "all" || result.sessions.some((s) => s.id === prev)
            ? prev
            : "all",
        );
      } catch (err) {
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
        setLoadError(mapClassesDbError(err));
      } finally {
        window.clearTimeout(slowTimer);
        if (!ctrl.signal.aborted && requestIdRef.current === reqId) {
          setLoading(false);
          setRefreshing(false);
          setSlow(false);
        }
      }
    },
    [institute.id],
  );

  // Parent passes key={office.id} so switching institutes mounts cleanly with reset state.
  useEffect(() => {
    const db = browserClient();
    if (!db) {
      queueMicrotask(() => {
        setLoadError({
          kind: "unknown",
          message: "Database client is not configured for this environment.",
        });
        setLoading(false);
      });
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const reqId = ++requestIdRef.current;
    const slowTimer = window.setTimeout(() => {
      if (!ctrl.signal.aborted && requestIdRef.current === reqId) setSlow(true);
    }, 4000);

    fetchClassesWorkspace(db, institute.id, ctrl.signal)
      .then((result) => {
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
        setData(result);
        setSessionFilter((prev) =>
          prev === "all" || result.sessions.some((s) => s.id === prev)
            ? prev
            : "all",
        );
      })
      .catch((err) => {
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
        setLoadError(mapClassesDbError(err));
      })
      .finally(() => {
        window.clearTimeout(slowTimer);
        if (!ctrl.signal.aborted && requestIdRef.current === reqId) {
          setLoading(false);
          setRefreshing(false);
          setSlow(false);
        }
      });

    return () => {
      window.clearTimeout(slowTimer);
      ctrl.abort();
    };
  }, [institute.id]);

  const termWritable = data ? isTermWritable(data.subscription) : false;
  const canManage = institute.admin && termWritable;

  const sessionMap = useMemo(
    () => new Map((data?.sessions ?? []).map((s) => [s.id, s])),
    [data],
  );

  const selectedSession =
    sessionFilter !== "all" ? (sessionMap.get(sessionFilter) ?? null) : null;

  const filteredClasses = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.classes.filter((cls) => {
      if (sessionFilter !== "all" && cls.session_id !== sessionFilter) {
        return false;
      }
      const clsBatches = data.batches.filter((b) => b.class_id === cls.id);
      if (statusFilter === "active") {
        if (cls.status !== "active") return false;
      } else {
        const hasArchivedBatch = clsBatches.some(
          (b) => b.status === "archived",
        );
        if (cls.status !== "archived" && !hasArchivedBatch) return false;
      }
      if (!q) return true;
      if (
        cls.name.toLowerCase().includes(q) ||
        (cls.description ?? "").toLowerCase().includes(q)
      ) {
        return true;
      }
      return clsBatches.some((b) => b.name.toLowerCase().includes(q));
    });
  }, [data, search, sessionFilter, statusFilter]);

  const stats = useMemo(() => {
    if (!data) {
      return {
        activeSessions: 0,
        activeClasses: 0,
        activeBatches: 0,
        limitedSeatsTotal: 0,
        limitedSeatsUsed: 0,
        hasUnlimitedBatch: false,
      };
    }
    const activeSessions = data.sessions.filter(
      (s) => s.status === "active",
    ).length;
    const activeClasses = data.classes.filter(
      (c) => c.status === "active",
    ).length;
    const activeBatchesList = data.batches.filter((b) => b.status === "active");
    let limitedSeatsTotal = 0;
    let limitedSeatsUsed = 0;
    let hasUnlimitedBatch = false;
    for (const b of activeBatchesList) {
      if (b.capacity !== null) {
        limitedSeatsTotal += b.capacity;
        limitedSeatsUsed += data.activeByBatch[b.id] ?? 0;
      } else {
        hasUnlimitedBatch = true;
      }
    }
    return {
      activeSessions,
      activeClasses,
      activeBatches: activeBatchesList.length,
      limitedSeatsTotal,
      limitedSeatsUsed,
      hasUnlimitedBatch,
    };
  }, [data]);

  const handleConfirmStatus = async () => {
    if (!confirmState || confirmBusy) return;
    const db = browserClient();
    if (!db) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (confirmState.kind === "session") {
        await rpcSetSessionStatus(
          db,
          institute.id,
          confirmState.id,
          confirmState.nextStatus,
        );
      } else if (confirmState.kind === "class") {
        await rpcSetClassStatus(
          db,
          institute.id,
          confirmState.id,
          confirmState.nextStatus,
        );
      } else {
        await rpcSetBatchStatus(
          db,
          institute.id,
          confirmState.id,
          confirmState.nextStatus,
        );
      }
      const verb =
        confirmState.nextStatus === "archived" ? "archived" : "restored";
      const label = confirmState.name;
      setConfirmState(null);
      await loadWorkspaceData({ silent: true });
      showToast(`${label} ${verb}.`);
    } catch (err) {
      setConfirmError(mapClassesDbError(err).message);
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="ci-wrap" aria-busy="true">
        {slow && (
          <div className="ci-banner ci-banner--info" role="status">
            <Clock size={17} />
            <span>
              Still loading your institute records. Thanks for waiting.
            </span>
          </div>
        )}
        <div className="ci-skeleton" />
        <div className="ci-skeleton" />
        <div className="ci-skeleton" />
      </div>
    );
  }

  if (loadError && !data) {
    const isMissing = loadError.kind === "missing_migration";
    return (
      <div className="ci-wrap">
        <section className="panel ci-card" style={{ display: "grid", gap: 12 }}>
          <div
            className={`ci-banner ${isMissing ? "ci-banner--warn" : "ci-banner--danger"}`}
            role="alert"
          >
            <AlertCircle size={18} />
            <div>
              <strong>
                {isMissing
                  ? "Classes & batches setup is not enabled yet"
                  : "Could not load classes and batches"}
              </strong>
              <p style={{ margin: "4px 0 0" }}>{loadError.message}</p>
            </div>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              className="ci-btn ci-btn--primary"
              onClick={() => void loadWorkspaceData()}
            >
              <RefreshCw size={15} /> Retry
            </button>
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={onBackToDashboard}
            >
              Back to dashboard
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (!data) return null;

  // Step 4 success panel or first-time guided setup for empty new institutes.
  if (wizardDone) {
    return (
      <div className="ci-wrap">
        <section className="panel ci-wizard">
          <div className="ci-steps" aria-label="Setup progress">
            <div className="ci-step is-done">1. Session</div>
            <div className="ci-step is-done">2. Class</div>
            <div className="ci-step is-done">3. Batch</div>
            <div className="ci-step is-active">4. Done</div>
          </div>
          <div style={{ display: "grid", gap: 8, textAlign: "center" }}>
            <CheckCircle2
              size={40}
              color="#059669"
              style={{ margin: "0 auto" }}
            />
            <h2 style={{ margin: 0, fontSize: 20, color: "#0f172a" }}>
              Your first class is ready
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, color: "#475569" }}>
              Created <strong>{wizardDone.cls.name}</strong> in{" "}
              <strong>{wizardDone.session.name}</strong>.
            </p>
          </div>
          <div className="ci-banner ci-banner--info">
            <Info size={17} />
            <span>
              Next, add more classes or batch timings anytime. Student
              admissions and transfers are managed in the Students workspace
              once enabled.
            </span>
          </div>
          <div className="ci-actions" style={{ justifyContent: "center" }}>
            <button
              type="button"
              className="ci-btn ci-btn--primary"
              onClick={() => setWizardDone(null)}
            >
              Open Classes workspace
            </button>
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={() => {
                const cls = wizardDone.cls;
                setWizardDone(null);
                setBatchModal({ mode: "create", cls });
              }}
            >
              <Plus size={15} /> Add another batch
            </button>
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={onBackToDashboard}
            >
              Back to dashboard
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (data.sessions.length === 0) {
    if (canManage) {
      return (
        <div className="ci-wrap">
          <FirstTimeWizard
            instituteId={institute.id}
            instituteName={institute.name}
            onCompleted={async (session, cls) => {
              await loadWorkspaceData({ silent: true });
              setWizardDone({ session, cls });
            }}
            onSessionCreated={async () => {
              await loadWorkspaceData({ silent: true });
            }}
          />
        </div>
      );
    }

    return (
      <div className="ci-wrap">
        {!institute.admin && (
          <div className="ci-banner ci-banner--info">
            <Info size={17} />
            <span>
              Read-only view: Only Institute Admins can set up academic
              sessions, classes and batches.
            </span>
          </div>
        )}
        {institute.admin && !termWritable && (
          <div className="ci-banner ci-banner--warn">
            <Lock size={17} />
            <span>
              Your institute subscription is currently read-only. You can view
              existing data, but creating new sessions or classes is paused.
            </span>
          </div>
        )}
        <section className="panel module-empty">
          <Layers />
          <h2>No classes set up yet</h2>
          <p>
            {institute.name} does not have any academic sessions, classes or
            batches configured yet.
          </p>
          <div className="ci-actions">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={() => void loadWorkspaceData()}
            >
              <RefreshCw size={15} /> Refresh
            </button>
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={onBackToDashboard}
            >
              Back to dashboard
            </button>
          </div>
        </section>
      </div>
    );
  }

  const defaultCreateSessionId =
    selectedSession?.status === "active"
      ? selectedSession.id
      : (data.sessions.find((s) => s.status === "active")?.id ??
        data.sessions[0].id);

  return (
    <div className="ci-wrap">
      <div className="ci-head">
        <div>
          <p className="ci-head-sub">
            Manage sessions, classes, batch timings, seat limits and fee
            defaults for <strong>{institute.name}</strong>.
          </p>
        </div>
        <div className="ci-actions">
          <button
            type="button"
            className="ci-btn ci-btn--secondary"
            onClick={() => void loadWorkspaceData({ silent: true })}
            disabled={refreshing}
          >
            <RefreshCw size={15} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          {canManage && (
            <>
              <button
                type="button"
                className="ci-btn ci-btn--secondary"
                onClick={() => setSessionModal({ mode: "create" })}
              >
                <CalendarDays size={15} /> New session
              </button>
              <button
                type="button"
                className="ci-btn ci-btn--primary"
                disabled={!data.sessions.some((s) => s.status === "active")}
                onClick={() =>
                  setClassModal({
                    mode: "create",
                    defaultSessionId: defaultCreateSessionId,
                  })
                }
              >
                <Plus size={15} /> New class
              </button>
            </>
          )}
        </div>
      </div>

      {loadError && (
        <div className="ci-banner ci-banner--danger" role="alert">
          <AlertCircle size={17} />
          <div style={{ flex: 1 }}>
            <strong>Refresh failed:</strong> {loadError.message}
          </div>
          <button
            type="button"
            className="ci-btn ci-btn--secondary ci-btn--sm"
            onClick={() => void loadWorkspaceData({ silent: true })}
          >
            Retry
          </button>
        </div>
      )}

      {!institute.admin && (
        <div className="ci-banner ci-banner--info" role="status">
          <Info size={17} />
          <span>
            Read-only view: You can browse active classes, batches and seat
            availability. Only Institute Admins can create, edit or archive
            them.
          </span>
        </div>
      )}

      {!termWritable && (
        <div className="ci-banner ci-banner--warn" role="status">
          <Lock size={17} />
          <span>
            Subscription is read-only ({data.subscription?.status ?? "inactive"}
            ). Existing classes and batch occupancy remain visible, while edits
            are paused until the subscription is active.
          </span>
        </div>
      )}

      {!data.batchCountsComplete && data.countsSource !== "unavailable" && (
        <div className="ci-banner ci-banner--warn" role="status">
          <Info size={17} />
          <span>
            Per-batch occupancy is incomplete or changed while loading. Refresh
            to retry. Capacity limits are always enforced by the database when
            saving.
          </span>
        </div>
      )}

      <div className="ci-stats" aria-label="Workspace summary">
        <div className="panel ci-stat">
          <small>Active students</small>
          <strong>
            {data.activeStudentTotal === null
              ? "—"
              : data.studentLimit !== null
                ? `${data.activeStudentTotal} / ${data.studentLimit}`
                : data.activeStudentTotal}
          </strong>
          <span>
            {data.activeStudentTotal === null
              ? "Count unavailable"
              : data.studentLimit !== null
                ? `${Math.max(0, data.studentLimit - data.activeStudentTotal)} plan places left${data.inactiveStudentTotal ? ` · ${data.inactiveStudentTotal} inactive` : ""}`
                : data.inactiveStudentTotal
                  ? `Active enrolled · ${data.inactiveStudentTotal} inactive`
                  : "Active enrolled"}
          </span>
        </div>
        <div className="panel ci-stat">
          <small>Sessions</small>
          <strong>{stats.activeSessions}</strong>
          <span>{data.sessions.length} total configured</span>
        </div>
        <div className="panel ci-stat">
          <small>Active classes</small>
          <strong>{stats.activeClasses}</strong>
          <span>Across active sessions</span>
        </div>
        <div className="panel ci-stat">
          <small>Active batches</small>
          <strong>{stats.activeBatches}</strong>
          <span>
            {!data.batchCountsComplete && stats.limitedSeatsTotal > 0
              ? `${stats.limitedSeatsTotal} capped seats (live check on edit)`
              : stats.limitedSeatsTotal > 0
                ? `${stats.limitedSeatsUsed}/${stats.limitedSeatsTotal} capped seats${stats.hasUnlimitedBatch ? " + unlimited" : ""}`
                : stats.hasUnlimitedBatch
                  ? "Unlimited seating"
                  : "No seats configured"}
          </span>
        </div>
      </div>

      <div className="panel ci-toolbar">
        <select
          aria-label="Academic session"
          value={sessionFilter}
          onChange={(e) => setSessionFilter(e.target.value)}
        >
          <option value="all">All sessions ({data.sessions.length})</option>
          {data.sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.status === "archived" ? " (Archived)" : ""}
            </option>
          ))}
        </select>

        {selectedSession && canManage && (
          <div className="ci-actions">
            <button
              type="button"
              className="ci-btn ci-btn--secondary ci-btn--sm"
              onClick={() =>
                setSessionModal({ mode: "edit", session: selectedSession })
              }
            >
              <Pencil size={13} /> Edit session
            </button>
            <button
              type="button"
              className="ci-btn ci-btn--secondary ci-btn--sm"
              onClick={() =>
                setConfirmState({
                  kind: "session",
                  id: selectedSession.id,
                  name: selectedSession.name,
                  nextStatus:
                    selectedSession.status === "active" ? "archived" : "active",
                  detail:
                    selectedSession.status === "active"
                      ? "Archive only succeeds if no active classes remain under this session."
                      : "Restoring this session will not automatically reopen archived classes or batches.",
                })
              }
            >
              {selectedSession.status === "active" ? (
                <>
                  <Archive size={13} /> Archive session
                </>
              ) : (
                <>
                  <RotateCcw size={13} /> Restore session
                </>
              )}
            </button>
          </div>
        )}

        <div className="ci-pills" role="tablist" aria-label="Status filter">
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "active"}
            onClick={() => setStatusFilter("active")}
          >
            Active
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === "archived"}
            onClick={() => setStatusFilter("archived")}
          >
            Archived
          </button>
        </div>

        <div className="ci-search-wrap">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search classes or batches"
            placeholder="Search classes or batches"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {selectedSession && (
        <div className="ci-banner ci-banner--info">
          <CalendarDays size={17} />
          <span>
            <strong>{selectedSession.name}</strong> ·{" "}
            {formatDbSessionRange(selectedSession)}{" "}
            <span
              className={`ci-badge ${sessionBadge(selectedSession, today).tone}`}
              style={{ marginLeft: 6 }}
            >
              {sessionBadge(selectedSession, today).label}
            </span>
          </span>
        </div>
      )}

      <p style={{ margin: 0, fontSize: 12, color: "#64748b" }}>
        Fee defaults shown below are reference previews only and never generate
        invoices. Manage individual admissions and transfers in the Students
        workspace once enabled.
      </p>

      {filteredClasses.length === 0 ? (
        <section className="panel module-empty">
          <Layers />
          <h2>
            {statusFilter === "archived"
              ? "No archived classes or batches"
              : search.trim()
                ? "No matching classes or batches"
                : "No classes in this view"}
          </h2>
          <p>
            {statusFilter === "archived"
              ? "Archived classes and batches will appear here so historical records remain visible."
              : search.trim()
                ? "Try clearing your search or switching sessions."
                : "Create your first class to start organizing batches and timings."}
          </p>
          {canManage &&
            statusFilter === "active" &&
            !search.trim() &&
            data.sessions.some((s) => s.status === "active") && (
              <button
                type="button"
                className="ci-btn ci-btn--primary"
                onClick={() =>
                  setClassModal({
                    mode: "create",
                    defaultSessionId: defaultCreateSessionId,
                  })
                }
              >
                <Plus size={15} /> Create class
              </button>
            )}
        </section>
      ) : (
        <div className="ci-class-list">
          {filteredClasses.map((cls) => {
            const parentSession = sessionMap.get(cls.session_id);
            const sState = parentSession
              ? deriveSessionState(parentSession, today)
              : "active";
            const clsBatches = data.batches.filter(
              (b) =>
                b.class_id === cls.id &&
                (statusFilter === "active"
                  ? b.status === "active"
                  : cls.status === "archived" || b.status === "archived"),
            );
            const classActiveStudents = data.batches
              .filter((b) => b.class_id === cls.id)
              .reduce((sum, b) => sum + (data.activeByBatch[b.id] ?? 0), 0);
            const parentOpen =
              cls.status === "active" && parentSession?.status === "active";

            return (
              <section key={cls.id} className="panel ci-class-card">
                <div className="ci-class-top">
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <h3>{cls.name}</h3>
                      {parentSession && (
                        <span
                          className={`ci-badge ${sessionBadge(parentSession, today).tone}`}
                        >
                          {parentSession.name}
                        </span>
                      )}
                      {cls.status === "archived" && (
                        <span className="ci-badge ci-badge--muted">
                          Archived class
                        </span>
                      )}
                    </div>
                    {cls.description && (
                      <p
                        style={{
                          margin: "4px 0 0",
                          fontSize: 13,
                          color: "#475569",
                        }}
                      >
                        {cls.description}
                      </p>
                    )}
                    <div className="ci-class-meta">
                      <span>
                        <Users
                          size={13}
                          style={{ display: "inline", verticalAlign: "-2px" }}
                        />{" "}
                        {data.batchCountsComplete
                          ? `${classActiveStudents} active student${classActiveStudents === 1 ? "" : "s"}`
                          : "Live count per batch"}
                      </span>
                      <span>
                        {clsBatches.length} batch
                        {clsBatches.length === 1 ? "" : "es"} shown
                      </span>
                      {cls.monthly_fee_paise !== null && (
                        <span>
                          Fee default: {formatPaiseINR(cls.monthly_fee_paise)}
                          /mo (preview)
                        </span>
                      )}
                    </div>
                  </div>
                  {canManage && (
                    <div className="ci-actions">
                      {parentOpen && (
                        <button
                          type="button"
                          className="ci-btn ci-btn--secondary ci-btn--sm"
                          onClick={() => setBatchModal({ mode: "create", cls })}
                        >
                          <Plus size={13} /> Add batch
                        </button>
                      )}
                      <button
                        type="button"
                        className="ci-btn ci-btn--secondary ci-btn--sm"
                        onClick={() => setClassModal({ mode: "edit", cls })}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className={`ci-btn ci-btn--sm ${cls.status === "active" ? "ci-btn--ghost-danger" : "ci-btn--secondary"}`}
                        onClick={() =>
                          setConfirmState({
                            kind: "class",
                            id: cls.id,
                            name: cls.name,
                            nextStatus:
                              cls.status === "active" ? "archived" : "active",
                            detail:
                              cls.status === "active"
                                ? "Archive only succeeds if all batches inside this class are archived."
                                : "Restoring this class requires its parent session to be active and will not automatically reopen archived batches.",
                          })
                        }
                      >
                        {cls.status === "active" ? (
                          <>
                            <Archive size={13} /> Archive
                          </>
                        ) : (
                          <>
                            <RotateCcw size={13} /> Restore
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {clsBatches.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
                    {statusFilter === "archived"
                      ? "No archived batches in this class."
                      : "No batches created yet. Add a batch so admissions can open once student enrollment is live."}
                  </p>
                ) : (
                  <div className="ci-batch-grid">
                    {clsBatches.map((batch) => {
                      const hasCount = data.batchCountsComplete;
                      const enrolled = hasCount
                        ? (data.activeByBatch[batch.id] ?? 0)
                        : null;
                      const isOpen =
                        batch.status === "active" &&
                        cls.status === "active" &&
                        sState === "active";
                      const isFull =
                        isOpen &&
                        enrolled !== null &&
                        batch.capacity !== null &&
                        enrolled >= batch.capacity;
                      const effectiveFee =
                        batch.monthly_fee_paise ?? cls.monthly_fee_paise;
                      const schedule = formatBatchSchedule({
                        days: batch.days ?? undefined,
                        start_time: formatDbTime(batch.start_time) || undefined,
                        end_time: formatDbTime(batch.end_time) || undefined,
                      });
                      const seatsLeft =
                        enrolled !== null && batch.capacity !== null
                          ? Math.max(0, batch.capacity - enrolled)
                          : null;
                      return (
                        <article
                          key={batch.id}
                          className={`ci-batch-row ${batch.status === "archived" ? "is-archived" : ""}`}
                        >
                          <div className="ci-batch-head">
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                                flexWrap: "wrap",
                              }}
                            >
                              <strong
                                style={{ fontSize: 14, color: "#0f172a" }}
                              >
                                {batch.name}
                              </strong>
                              {batch.is_default && (
                                <span className="ci-badge ci-badge--info">
                                  Default
                                </span>
                              )}
                              {isFull && (
                                <span className="ci-badge ci-badge--warn">
                                  Full
                                </span>
                              )}
                              {!isOpen && (
                                <span className="ci-badge ci-badge--danger">
                                  Admissions closed
                                </span>
                              )}
                            </div>
                            {canManage && (
                              <div className="ci-actions" style={{ gap: 4 }}>
                                <button
                                  type="button"
                                  className="ci-btn ci-btn--secondary ci-btn--sm"
                                  aria-label={`Edit batch ${batch.name}`}
                                  onClick={() =>
                                    setBatchModal({ mode: "edit", cls, batch })
                                  }
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  type="button"
                                  className={`ci-btn ci-btn--sm ${batch.status === "active" ? "ci-btn--ghost-danger" : "ci-btn--secondary"}`}
                                  aria-label={`${batch.status === "active" ? "Archive" : "Restore"} batch ${batch.name}`}
                                  onClick={() =>
                                    setConfirmState({
                                      kind: "batch",
                                      id: batch.id,
                                      name: `${cls.name} — ${batch.name}`,
                                      nextStatus:
                                        batch.status === "active"
                                          ? "archived"
                                          : "active",
                                      detail:
                                        batch.status === "active"
                                          ? "Archive only succeeds if no active students are enrolled in this batch."
                                          : "Restoring requires both parent session and class to be active.",
                                    })
                                  }
                                >
                                  {batch.status === "active" ? (
                                    <Archive size={12} />
                                  ) : (
                                    <RotateCcw size={12} />
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="ci-batch-meta">
                            <span>{schedule}</span>
                            <span>
                              {enrolled === null
                                ? batch.capacity !== null
                                  ? `Seat limit: ${batch.capacity}`
                                  : "Unlimited seats"
                                : batch.capacity !== null
                                  ? `${enrolled}/${batch.capacity} seats (${seatsLeft} left)`
                                  : `${enrolled} enrolled · Unlimited`}
                            </span>
                            <span>
                              {effectiveFee !== null
                                ? `${batch.monthly_fee_paise !== null ? "Override" : "Class default"}: ${formatPaiseINR(effectiveFee)}/mo`
                                : "No fee default"}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {sessionModal && (
        <SessionModal
          instituteId={institute.id}
          state={sessionModal}
          onClose={() => setSessionModal(null)}
          onSaved={async (saved) => {
            setSessionModal(null);
            await loadWorkspaceData({ silent: true });
            showToast(
              sessionModal.mode === "create"
                ? `Session “${saved.name}” created.`
                : `Session “${saved.name}” updated.`,
            );
          }}
        />
      )}

      {classModal && (
        <ClassModal
          instituteId={institute.id}
          sessions={data.sessions}
          state={classModal}
          onClose={() => setClassModal(null)}
          onSaved={async (saved) => {
            setClassModal(null);
            await loadWorkspaceData({ silent: true });
            showToast(
              classModal.mode === "create"
                ? `Class “${saved.name}” created.`
                : `Class “${saved.name}” updated.`,
            );
          }}
        />
      )}

      {batchModal && (
        <BatchModal
          instituteId={institute.id}
          state={batchModal}
          enrolledCount={
            batchModal.mode === "edit" && data.batchCountsComplete
              ? (data.activeByBatch[batchModal.batch.id] ?? 0)
              : null
          }
          onClose={() => setBatchModal(null)}
          onSaved={async (saved) => {
            setBatchModal(null);
            await loadWorkspaceData({ silent: true });
            showToast(
              batchModal.mode === "create"
                ? `Batch “${saved.name}” created.`
                : `Batch “${saved.name}” updated.`,
            );
          }}
        />
      )}

      {confirmState && (
        <div
          className="ci-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ci-confirm-title"
          onClick={() => !confirmBusy && setConfirmState(null)}
        >
          <div className="ci-modal" onClick={(e) => e.stopPropagation()}>
            <h2 id="ci-confirm-title">
              {confirmState.nextStatus === "archived" ? "Archive" : "Restore"}{" "}
              {confirmState.name}?
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, color: "#475569" }}>
              {confirmState.detail}
            </p>
            {confirmError && (
              <p className="ci-err" role="alert">
                {confirmError}
              </p>
            )}
            <div className="ci-modal-foot">
              <button
                type="button"
                className="ci-btn ci-btn--secondary"
                disabled={confirmBusy}
                onClick={() => {
                  setConfirmState(null);
                  setConfirmError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`ci-btn ${confirmState.nextStatus === "archived" ? "ci-btn--danger" : "ci-btn--primary"}`}
                disabled={confirmBusy}
                onClick={() => void handleConfirmStatus()}
              >
                {confirmBusy
                  ? "Saving…"
                  : confirmState.nextStatus === "archived"
                    ? "Confirm archive"
                    : "Confirm restore"}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="ci-toast" role="status" aria-live="polite">
          <CheckCircle2 size={16} color="#34d399" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Guided First-Time Institute Setup (4 steps, zero fictional inserts)
// ---------------------------------------------------------------------------

function FirstTimeWizard({
  instituteId,
  instituteName,
  onCompleted,
  onSessionCreated,
}: {
  instituteId: string;
  instituteName: string;
  onCompleted: (session: DbSession, cls: DbClass) => Promise<void>;
  onSessionCreated: () => Promise<void>;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [createdSession, setCreatedSession] = useState<DbSession | null>(null);

  const [sessionKind, setSessionKind] = useState<"dated" | "ongoing">("dated");
  const [sessionName, setSessionName] = useState("2026–27");
  const [startsOn, setStartsOn] = useState("2026-04-01");
  const [endsOn, setEndsOn] = useState("2027-03-31");

  const [className, setClassName] = useState("");
  const [description, setDescription] = useState("");
  const [feeRupees, setFeeRupees] = useState("");

  const [autoBatch, setAutoBatch] = useState(true);
  const [defaultBatchName, setDefaultBatchName] = useState("Main batch");

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const saveStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (!sessionName.trim()) {
      setError("Enter a session name.");
      return;
    }
    if (
      sessionKind === "dated" &&
      (!startsOn || !endsOn || endsOn < startsOn)
    ) {
      setError("Enter valid start and end dates.");
      return;
    }
    const db = browserClient();
    if (!db) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const saved = await rpcCreateSession(db, instituteId, {
        name: sessionName,
        kind: sessionKind,
        startsOn: sessionKind === "dated" ? startsOn : null,
        endsOn: sessionKind === "dated" ? endsOn : null,
      });
      setCreatedSession(saved);
      setStep(2);
    } catch (err) {
      setError(mapClassesDbError(err).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const advanceStep2 = (e: React.FormEvent) => {
    e.preventDefault();
    if (className.trim().length < 2) {
      setError("Enter a class or program name (at least 2 characters).");
      return;
    }
    const fee = parseRupeesToPaise(feeRupees);
    if (!fee.ok) {
      setError(fee.error);
      return;
    }
    setError(null);
    setStep(3);
  };

  const saveStep3 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current || !createdSession) return;
    const fee = parseRupeesToPaise(feeRupees);
    if (!fee.ok) {
      setError(fee.error);
      return;
    }
    const db = browserClient();
    if (!db) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const cls = await rpcCreateClass(db, instituteId, {
        sessionId: createdSession.id,
        name: className,
        description: description || null,
        monthlyFeePaise: fee.value ?? null,
        autoCreateBatch: autoBatch,
        defaultBatchName: autoBatch ? defaultBatchName || "Main batch" : null,
      });
      await onCompleted(createdSession, cls);
    } catch (err) {
      setError(mapClassesDbError(err).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="panel ci-wizard">
      <div style={{ display: "grid", gap: 4 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            color: "#1d4ed8",
            fontSize: 12.5,
            fontWeight: 650,
          }}
        >
          <Sparkles size={15} /> First-time setup
        </div>
        <h2 style={{ margin: 0, fontSize: 20, color: "#0f172a" }}>
          Set up classes for {instituteName}
        </h2>
        <p style={{ margin: 0, fontSize: 13.5, color: "#475569" }}>
          Start with a session and your first class. No sample students or
          classes are added automatically.
        </p>
      </div>

      <div className="ci-steps" aria-label="Setup steps">
        <div className={`ci-step ${step === 1 ? "is-active" : "is-done"}`}>
          1. Session
        </div>
        <div
          className={`ci-step ${step === 2 ? "is-active" : step > 2 ? "is-done" : ""}`}
        >
          2. Class
        </div>
        <div className={`ci-step ${step === 3 ? "is-active" : ""}`}>
          3. Batch
        </div>
        <div className="ci-step">4. Done</div>
      </div>

      {step === 1 && (
        <form
          onSubmit={(e) => void saveStep1(e)}
          style={{ display: "grid", gap: 12 }}
        >
          <div className="ci-field">
            <label>Session type</label>
            <div className="ci-pills" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sessionKind === "dated"}
                onClick={() => {
                  setSessionKind("dated");
                  setSessionName("2026–27");
                }}
              >
                Academic dates
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sessionKind === "ongoing"}
                onClick={() => {
                  setSessionKind("ongoing");
                  setSessionName("Year-round");
                }}
              >
                Year-round ongoing
              </button>
            </div>
          </div>
          <div className="ci-field">
            <label htmlFor="wiz-ses-name">Session name *</label>
            <input
              id="wiz-ses-name"
              required
              maxLength={80}
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="e.g. 2026–27 or Year-round"
            />
          </div>
          {sessionKind === "dated" && (
            <div className="ci-row-2">
              <div className="ci-field">
                <label htmlFor="wiz-ses-start">Start date *</label>
                <input
                  id="wiz-ses-start"
                  type="date"
                  required
                  value={startsOn}
                  onChange={(e) => setStartsOn(e.target.value)}
                />
              </div>
              <div className="ci-field">
                <label htmlFor="wiz-ses-end">End date *</label>
                <input
                  id="wiz-ses-end"
                  type="date"
                  required
                  value={endsOn}
                  onChange={(e) => setEndsOn(e.target.value)}
                />
              </div>
            </div>
          )}
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="submit"
              className="ci-btn ci-btn--primary"
              disabled={busy}
            >
              {busy ? "Saving session…" : "Save session & continue"}
            </button>
          </div>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={advanceStep2} style={{ display: "grid", gap: 12 }}>
          <div className="ci-banner ci-banner--info">
            <CheckCircle2 size={16} />
            <span>
              Session saved: <strong>{createdSession?.name}</strong>
            </span>
          </div>
          <div className="ci-field">
            <label htmlFor="wiz-cls-name">First class or program name *</label>
            <input
              id="wiz-cls-name"
              required
              maxLength={80}
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="e.g. Class 10 Maths or U-16 Training"
            />
          </div>
          <div className="ci-field">
            <label htmlFor="wiz-cls-desc">Description (optional)</label>
            <textarea
              id="wiz-cls-desc"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional short note about this class"
            />
          </div>
          <div className="ci-field">
            <label htmlFor="wiz-cls-fee">
              Default monthly fee in ₹ (optional preview)
            </label>
            <input
              id="wiz-cls-fee"
              inputMode="decimal"
              value={feeRupees}
              onChange={(e) => setFeeRupees(e.target.value)}
              placeholder="e.g. 1500 (never auto-billed)"
            />
          </div>
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              onClick={() => void onSessionCreated()}
            >
              Skip class for now
            </button>
            <button type="submit" className="ci-btn ci-btn--primary">
              Continue to batch setup
            </button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form
          onSubmit={(e) => void saveStep3(e)}
          style={{ display: "grid", gap: 12 }}
        >
          <label className="ci-check">
            <input
              type="checkbox"
              checked={autoBatch}
              onChange={(e) => setAutoBatch(e.target.checked)}
            />
            Automatically create a default batch for{" "}
            <strong>{className}</strong>
          </label>
          {autoBatch && (
            <div className="ci-field">
              <label htmlFor="wiz-bat-name">Default batch name</label>
              <input
                id="wiz-bat-name"
                maxLength={60}
                value={defaultBatchName}
                onChange={(e) => setDefaultBatchName(e.target.value)}
                placeholder="Main batch"
              />
            </div>
          )}
          <p style={{ margin: 0, fontSize: 12.5, color: "#64748b" }}>
            You can add more batches, timings, seat caps and fee overrides right
            after setup.
          </p>
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep(2);
              }}
            >
              Back
            </button>
            <button
              type="submit"
              className="ci-btn ci-btn--primary"
              disabled={busy}
            >
              {busy ? "Creating…" : "Create class & finish"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Dirty-safe modal wrapper
// ---------------------------------------------------------------------------

function ModalShell({
  title,
  dirty,
  busy,
  onClose,
  children,
}: {
  title: string;
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  children: (requestClose: () => void) => React.ReactNode;
}) {
  const [askDiscard, setAskDiscard] = useState(false);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (dirty) setAskDiscard(true);
    else onClose();
  }, [busy, dirty, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestClose]);

  return (
    <div
      className="ci-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={requestClose}
    >
      <div className="ci-modal" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <h2>{title}</h2>
          <button
            type="button"
            className="ci-btn ci-btn--secondary ci-btn--sm"
            aria-label="Close dialog"
            onClick={requestClose}
            disabled={busy}
          >
            <X size={15} />
          </button>
        </div>

        {askDiscard && (
          <div className="ci-banner ci-banner--warn" role="alert">
            <AlertCircle size={16} />
            <div style={{ flex: 1 }}>
              <strong>Discard unsaved changes?</strong>
              <div className="ci-actions" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="ci-btn ci-btn--secondary ci-btn--sm"
                  onClick={() => setAskDiscard(false)}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className="ci-btn ci-btn--danger ci-btn--sm"
                  onClick={onClose}
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}

        {children(requestClose)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Session Create / Edit Modal
// ---------------------------------------------------------------------------

function SessionModal({
  instituteId,
  state,
  onClose,
  onSaved,
}: {
  instituteId: string;
  state: SessionModalState;
  onClose: () => void;
  onSaved: (s: DbSession) => Promise<void>;
}) {
  const initial = state.mode === "edit" ? state.session : null;
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<"dated" | "ongoing">(
    initial?.kind ?? "dated",
  );
  const [startsOn, setStartsOn] = useState(initial?.starts_on ?? "2026-04-01");
  const [endsOn, setEndsOn] = useState(initial?.ends_on ?? "2027-03-31");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const dirty = initial
    ? name !== initial.name ||
      kind !== initial.kind ||
      (kind === "dated" &&
        (startsOn !== (initial.starts_on ?? "") ||
          endsOn !== (initial.ends_on ?? "")))
    : Boolean(name.trim());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (name.trim().length < 2) {
      setError("Enter a session name (at least 2 characters).");
      return;
    }
    if (kind === "dated" && (!startsOn || !endsOn || endsOn < startsOn)) {
      setError("End date must be on or after start date.");
      return;
    }
    const db = browserClient();
    if (!db) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const saved =
        state.mode === "create"
          ? await rpcCreateSession(db, instituteId, {
              name,
              kind,
              startsOn: kind === "dated" ? startsOn : null,
              endsOn: kind === "dated" ? endsOn : null,
            })
          : await rpcUpdateSession(db, instituteId, state.session.id, {
              name,
              kind,
              startsOn: kind === "dated" ? startsOn : null,
              endsOn: kind === "dated" ? endsOn : null,
            });
      await onSaved(saved);
    } catch (err) {
      setError(mapClassesDbError(err).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={state.mode === "create" ? "Create session" : "Edit session"}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
    >
      {(requestClose) => (
        <form
          onSubmit={(e) => void submit(e)}
          style={{ display: "grid", gap: 12 }}
        >
          <div className="ci-field">
            <label>Session type</label>
            <div className="ci-pills" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={kind === "dated"}
                onClick={() => setKind("dated")}
              >
                Academic dates
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={kind === "ongoing"}
                onClick={() => setKind("ongoing")}
              >
                Year-round ongoing
              </button>
            </div>
          </div>
          <div className="ci-field">
            <label htmlFor="ses-name">Session name *</label>
            <input
              id="ses-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. 2026–27"
            />
          </div>
          {kind === "dated" && (
            <div className="ci-row-2">
              <div className="ci-field">
                <label htmlFor="ses-start">Start date *</label>
                <input
                  id="ses-start"
                  type="date"
                  required
                  value={startsOn}
                  onChange={(e) => setStartsOn(e.target.value)}
                />
              </div>
              <div className="ci-field">
                <label htmlFor="ses-end">End date *</label>
                <input
                  id="ses-end"
                  type="date"
                  required
                  value={endsOn}
                  onChange={(e) => setEndsOn(e.target.value)}
                />
              </div>
            </div>
          )}
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              disabled={busy}
              onClick={requestClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="ci-btn ci-btn--primary"
              disabled={busy}
            >
              {busy
                ? "Saving…"
                : state.mode === "create"
                  ? "Create session"
                  : "Save changes"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Class Create / Edit Modal
// ---------------------------------------------------------------------------

function ClassModal({
  instituteId,
  sessions,
  state,
  onClose,
  onSaved,
}: {
  instituteId: string;
  sessions: DbSession[];
  state: ClassModalState;
  onClose: () => void;
  onSaved: (c: DbClass) => Promise<void>;
}) {
  const initial = state.mode === "edit" ? state.cls : null;
  const [sessionId, setSessionId] = useState(
    state.mode === "create" ? state.defaultSessionId : state.cls.session_id,
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [feeRupees, setFeeRupees] = useState(
    initial?.monthly_fee_paise !== null &&
      initial?.monthly_fee_paise !== undefined
      ? paiseToRupeesInput(initial.monthly_fee_paise)
      : "",
  );
  const [autoBatch, setAutoBatch] = useState(true);
  const [defaultBatchName, setDefaultBatchName] = useState("Main batch");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const activeSessions = sessions.filter((s) => s.status === "active");
  const dirty = initial
    ? name !== initial.name ||
      description !== (initial.description ?? "") ||
      feeRupees !==
        (initial.monthly_fee_paise !== null
          ? paiseToRupeesInput(initial.monthly_fee_paise)
          : "")
    : Boolean(name.trim() || description.trim() || feeRupees.trim());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (name.trim().length < 2) {
      setError("Enter a class name (at least 2 characters).");
      return;
    }
    const fee = parseRupeesToPaise(feeRupees);
    if (!fee.ok) {
      setError(fee.error);
      return;
    }
    const db = browserClient();
    if (!db) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const saved =
        state.mode === "create"
          ? await rpcCreateClass(db, instituteId, {
              sessionId,
              name,
              description: description || null,
              monthlyFeePaise: fee.value ?? null,
              autoCreateBatch: autoBatch,
              defaultBatchName: autoBatch
                ? defaultBatchName || "Main batch"
                : null,
            })
          : await rpcUpdateClass(db, instituteId, state.cls.id, {
              name,
              description: description || null,
              monthlyFeePaise: fee.value ?? null,
            });
      await onSaved(saved);
    } catch (err) {
      setError(mapClassesDbError(err).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={state.mode === "create" ? "Create class" : "Edit class"}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
    >
      {(requestClose) => (
        <form
          onSubmit={(e) => void submit(e)}
          style={{ display: "grid", gap: 12 }}
        >
          {state.mode === "create" && (
            <div className="ci-field">
              <label htmlFor="cls-session">Academic session *</label>
              <select
                id="cls-session"
                required
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
              >
                {activeSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="ci-field">
            <label htmlFor="cls-name">Class / program name *</label>
            <input
              id="cls-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Class 10 Maths"
            />
          </div>
          <div className="ci-field">
            <label htmlFor="cls-desc">Description (optional)</label>
            <textarea
              id="cls-desc"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description"
            />
          </div>
          <div className="ci-field">
            <label htmlFor="cls-fee">
              Default monthly fee in ₹ (optional preview)
            </label>
            <input
              id="cls-fee"
              inputMode="decimal"
              value={feeRupees}
              onChange={(e) => setFeeRupees(e.target.value)}
              placeholder="Leave blank if no default"
            />
          </div>
          {state.mode === "create" && (
            <>
              <label className="ci-check">
                <input
                  type="checkbox"
                  checked={autoBatch}
                  onChange={(e) => setAutoBatch(e.target.checked)}
                />
                Create default batch automatically
              </label>
              {autoBatch && (
                <div className="ci-field">
                  <label htmlFor="cls-default-batch">Default batch name</label>
                  <input
                    id="cls-default-batch"
                    maxLength={60}
                    value={defaultBatchName}
                    onChange={(e) => setDefaultBatchName(e.target.value)}
                    placeholder="Main batch"
                  />
                </div>
              )}
            </>
          )}
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              disabled={busy}
              onClick={requestClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="ci-btn ci-btn--primary"
              disabled={busy}
            >
              {busy
                ? "Saving…"
                : state.mode === "create"
                  ? "Create class"
                  : "Save changes"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Batch Create / Edit Modal
// ---------------------------------------------------------------------------

function BatchModal({
  instituteId,
  state,
  enrolledCount,
  onClose,
  onSaved,
}: {
  instituteId: string;
  state: BatchModalState;
  enrolledCount: number | null;
  onClose: () => void;
  onSaved: (b: DbBatch) => Promise<void>;
}) {
  const initial = state.mode === "edit" ? state.batch : null;
  const [liveEnrolled, setLiveEnrolled] = useState<number | null>(
    state.mode === "edit" ? enrolledCount : 0,
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [isDefault, setIsDefault] = useState(initial?.is_default ?? false);
  const [days, setDays] = useState<Weekday[]>(initial?.days ?? []);
  const [startTime, setStartTime] = useState(
    formatDbTime(initial?.start_time ?? null),
  );
  const [endTime, setEndTime] = useState(
    formatDbTime(initial?.end_time ?? null),
  );
  const [capacity, setCapacity] = useState(
    initial?.capacity !== null && initial?.capacity !== undefined
      ? String(initial.capacity)
      : "",
  );
  const [feeRupees, setFeeRupees] = useState(
    initial?.monthly_fee_paise !== null &&
      initial?.monthly_fee_paise !== undefined
      ? paiseToRupeesInput(initial.monthly_fee_paise)
      : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // When workspace occupancy scan was bounded/unavailable, fetch this single batch count on demand.
  useEffect(() => {
    if (state.mode !== "edit" || enrolledCount !== null) return;
    const db = browserClient();
    if (!db) return;
    const ctrl = new AbortController();
    fetchBatchStudentCount(db, instituteId, state.batch.id, ctrl.signal)
      .then((row) => {
        if (!ctrl.signal.aborted && row) setLiveEnrolled(row.active_count);
      })
      .catch(() => {
        // Server RPC remains authoritative if on-demand lookup fails.
      });
    return () => ctrl.abort();
  }, [enrolledCount, instituteId, state]);

  const toggleDay = (d: Weekday) =>
    setDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d],
    );

  const dirty = initial
    ? name !== initial.name ||
      isDefault !== initial.is_default ||
      days.join(",") !== (initial.days ?? []).join(",") ||
      startTime !== formatDbTime(initial.start_time) ||
      endTime !== formatDbTime(initial.end_time) ||
      capacity !==
        (initial.capacity !== null ? String(initial.capacity) : "") ||
      feeRupees !==
        (initial.monthly_fee_paise !== null
          ? paiseToRupeesInput(initial.monthly_fee_paise)
          : "")
    : Boolean(
        name.trim() ||
        days.length ||
        startTime ||
        endTime ||
        capacity.trim() ||
        feeRupees.trim(),
      );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (name.trim().length < 2) {
      setError("Enter a batch name (at least 2 characters).");
      return;
    }
    if ((startTime && !endTime) || (!startTime && endTime)) {
      setError("Set both start and end time, or leave both empty.");
      return;
    }
    if (startTime && endTime && endTime <= startTime) {
      setError("End time must be after start time.");
      return;
    }
    let capVal: number | null = null;
    if (capacity.trim()) {
      if (!/^\d+$/.test(capacity.trim()) || Number(capacity.trim()) < 1) {
        setError("Capacity must be a whole number of 1 or more.");
        return;
      }
      capVal = Number(capacity.trim());
      if (
        state.mode === "edit" &&
        liveEnrolled !== null &&
        capVal < liveEnrolled
      ) {
        setError(
          `Capacity cannot be less than ${liveEnrolled} currently active students.`,
        );
        return;
      }
    }
    const fee = parseRupeesToPaise(feeRupees);
    if (!fee.ok) {
      setError(fee.error);
      return;
    }
    const db = browserClient();
    if (!db) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const orderedDays = WEEKDAYS.filter((d) => days.includes(d));
      const saved =
        state.mode === "create"
          ? await rpcCreateBatch(db, instituteId, {
              sessionId: state.cls.session_id,
              classId: state.cls.id,
              name,
              isDefault,
              days: orderedDays.length ? orderedDays : null,
              startTime: startTime || null,
              endTime: endTime || null,
              capacity: capVal,
              monthlyFeePaise: fee.value ?? null,
            })
          : await rpcUpdateBatch(db, instituteId, state.batch.id, {
              name,
              isDefault,
              days: orderedDays.length ? orderedDays : null,
              startTime: startTime || null,
              endTime: endTime || null,
              capacity: capVal,
              monthlyFeePaise: fee.value ?? null,
            });
      await onSaved(saved);
    } catch (err) {
      setError(mapClassesDbError(err).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={
        state.mode === "create"
          ? `Add batch — ${state.cls.name}`
          : `Edit batch — ${state.batch.name}`
      }
      dirty={dirty}
      busy={busy}
      onClose={onClose}
    >
      {(requestClose) => (
        <form
          onSubmit={(e) => void submit(e)}
          style={{ display: "grid", gap: 12 }}
        >
          <div className="ci-field">
            <label htmlFor="bat-name">Batch name *</label>
            <input
              id="bat-name"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Morning 6am"
            />
          </div>
          <label className="ci-check">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            Set as default batch for {state.cls.name}
          </label>
          <div className="ci-field">
            <label>Weekly days (optional)</label>
            <div className="ci-days">
              {WEEKDAYS.map((day) => {
                const selected = days.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={selected}
                    className={`ci-day-btn ${selected ? "is-selected" : ""}`}
                    onClick={() => toggleDay(day)}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="ci-row-2">
            <div className="ci-field">
              <label htmlFor="bat-start">Start time</label>
              <input
                id="bat-start"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="ci-field">
              <label htmlFor="bat-end">End time</label>
              <input
                id="bat-end"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>
          <div className="ci-row-2">
            <div className="ci-field">
              <label htmlFor="bat-cap">Seat limit (optional)</label>
              <input
                id="bat-cap"
                inputMode="numeric"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                placeholder="Unlimited"
              />
            </div>
            <div className="ci-field">
              <label htmlFor="bat-fee">Fee override in ₹ (optional)</label>
              <input
                id="bat-fee"
                inputMode="decimal"
                value={feeRupees}
                onChange={(e) => setFeeRupees(e.target.value)}
                placeholder={
                  state.cls.monthly_fee_paise !== null
                    ? `Class default: ${paiseToRupeesInput(state.cls.monthly_fee_paise)}`
                    : "Leave blank"
                }
              />
            </div>
          </div>
          {error && (
            <p className="ci-err" role="alert">
              {error}
            </p>
          )}
          <div className="ci-modal-foot">
            <button
              type="button"
              className="ci-btn ci-btn--secondary"
              disabled={busy}
              onClick={requestClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="ci-btn ci-btn--primary"
              disabled={busy}
            >
              {busy
                ? "Saving…"
                : state.mode === "create"
                  ? "Create batch"
                  : "Save changes"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}
