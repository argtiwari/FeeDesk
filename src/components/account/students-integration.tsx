"use client";
import { useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { browserClient } from "@/lib/supabase";
import {
  studentApi,
  history,
  profileIntent,
  transition,
  type Filters,
  type StudentApi,
} from "@/lib/student-api";
import { DEACTIVATION_REASONS } from "@/lib/student-types";
import { StudentList } from "../students/student-list";
import { StudentProfile } from "../students/student-profile";
import { AdmissionDrawer } from "../students/admission-drawer";
import { MoveStudent } from "./student-move";
import {
  useRead,
  ReadStatus,
  StudentDialog,
  useStudentWriter,
} from "./student-requests";
import "../students/students.css";
import "./students-integration.css";

const defaults: Filters = { active: true, classId: "", batchId: "", query: "" };
export default function Students({
  institute,
}: {
  institute: { id: string; admin: boolean };
}) {
  const db = browserClient();
  if (!db) return <p role="alert">Student management is unavailable.</p>;
  return (
    <Directory api={studentApi(db, institute.id)} admin={institute.admin} />
  );
}
function Directory({ api, admin }: { api: StudentApi; admin: boolean }) {
  const [filters, filter] = useState(defaults);
  const [pages, page] = useState<string[]>([]);
  const [revision, bump] = useState(0);
  const [selection, select] = useState<{ id: string; edit: boolean }>();
  const [moving, move] = useState(false);
  const [creating, create] = useState(false);
  const [mobile, setMobile] = useState("");
  const [batch, choose] = useState("");
  const [notice, tell] = useState("");
  const [denied, deny] = useState(false);
  function change(update: Partial<Filters>) {
    filter({ ...filters, ...update });
    page([]);
    tell("");
  }
  function refresh() {
    page([]);
    bump((n) => n + 1);
    move(false);
  }
  function close() {
    setMobile("");
    create(false);
    choose("");
    select(undefined);
    move(false);
  }
  const catalog = useRead(
    denied ? null : "catalog" + revision,
    async (signal) => {
      const [data, counts] = await Promise.all([
        api.hierarchy(signal),
        api.counts(signal),
      ]);
      return { ...data, counts };
    },
    0,
    true,
  );
  const cursor = pages.at(-1) ?? null;
  const roster = useRead(
    denied ? null : JSON.stringify([filters, cursor, revision]),
    (signal) => api.search(filters, cursor, signal),
    200,
  );
  const profile = useRead(
    !denied && selection ? selection.id + ":" + revision : null,
    (signal) => api.profile(selection!.id, signal),
  );
  const shared = useRead(
    !denied && creating && /^[6-9]\d{9}$/.test(mobile)
      ? mobile + ":" + revision
      : null,
    (signal) => api.duplicates({ name: "", mobile }, signal),
    350,
  );
  const seats = useRead(
    !denied && creating && batch ? batch + ":" + revision : null,
    (signal) => api.counts(signal, batch),
  );
  const writer = useStudentWriter(
    api,
    () => {
      refresh();
      tell("Student record saved.");
    },
    () => {
      refresh();
      setMobile("");
      create(false);
      choose("");
      if (selection) select({ ...selection, edit: false });
      tell("Review refreshed records before submitting more changes.");
    },
    () => deny(true),
    () => {
      catalog.retry();
      seats.retry();
    },
  );
  if (
    denied ||
    [catalog, roster, profile, seats, shared].some(
      (v) => v.error?.kind === "denied",
    )
  )
    return (
      <div role="alert">
        Access unavailable. Refresh to check your permissions and subscription.{" "}
        <button className="sm-text-btn" onClick={() => location.reload()}>
          Refresh
        </button>
      </div>
    );
  if (!catalog.data) return <ReadStatus state={catalog} />;
  const {
    counts,
    writable,
    destinations,
    options,
    classes,
    sessions,
    batches,
    open,
  } = catalog.data;
  const {
    active_count: used,
    inactive_count: inactive,
    student_limit: limit,
  } = counts;
  const full = used >= limit;
  const canEdit = admin && writable;
  const person = profile.data?.student;
  const fullProfile = admin && person && "whatsapp_same" in person;
  const edit = selection?.edit && canEdit && fullProfile ? person : undefined;
  const batchMap = new Map(options.map((o) => [o.id, o]));
  const names = new Map(options.map((o) => [o.id, o.label]));
  const batchFull =
    seats.data?.batch_capacity != null &&
    seats.data.active_count >= seats.data.batch_capacity;
  const current = roster.data;
  const next = current?.next;
  return (
    <div className="student-live">
      <div className="sm-page-head">
        <div className="sm-capacity">
          <span className="sm-capacity-text">
            <strong>
              {used}/{limit}
            </strong>{" "}
            active students ·{" "}
            <span className={full ? "sm-seats-full" : "sm-seats-left"}>
              {Math.max(0, limit - used)} places available
            </span>
          </span>
          <div
            className={
              "sm-capacity-bar sm-capacity-bar--" +
              (full ? "danger" : used >= limit * 0.9 ? "warning" : "ok")
            }
            role="progressbar"
            aria-label="Active student plan capacity"
            aria-valuenow={Math.min(used, limit)}
            aria-valuemin={0}
            aria-valuemax={limit}
          >
            <span
              style={{ width: Math.min(100, (100 * used) / limit) + "%" }}
            />
          </div>
        </div>
        {writable && (
          <button
            className="sm-btn sm-btn--primary"
            disabled={full || !destinations.length || catalog.loading}
            onClick={() => {
              tell("");
              create(true);
            }}
          >
            <Plus size={18} />
            Add student
          </button>
        )}
      </div>
      {!writable ? (
        <p role="status">Read only. Check your institute subscription.</p>
      ) : (
        !destinations.length && (
          <p role="status">
            An active class and batch in an open session are required for
            admission.
          </p>
        )
      )}
      {notice && (
        <p role="status" className="student-message">
          {notice}
        </p>
      )}
      <ReadStatus state={catalog} />
      <section className="panel sm-directory-panel">
        <div className="sm-status-bar">
          <div
            className="sm-pill-tabs"
            role="group"
            aria-label="Enrollment status"
          >
            {(
              [
                [true, "Active", used],
                [false, "Inactive", inactive],
                [null, "All", used + inactive],
              ] as const
            ).map(([active, label, count]) => (
              <button
                key={label}
                aria-pressed={filters.active === active}
                onClick={() => change({ active })}
              >
                {label}
                <span className="sm-tab-count">{count}</span>
              </button>
            ))}
          </div>
          <button
            className="sm-text-btn"
            disabled={catalog.loading}
            onClick={() => {
              tell("");
              refresh();
            }}
          >
            Refresh directory
          </button>
        </div>
        <div className="sm-toolbar">
          <div className="sm-search-box">
            <Search size={18} />
            <input
              type="search"
              aria-label="Search students"
              placeholder="Search name, ID or mobile"
              value={filters.query}
              onChange={(e) => change({ query: e.target.value })}
            />
            {filters.query && (
              <button
                className="sm-icon-btn sm-search-clear"
                aria-label="Clear search"
                onClick={() => change({ query: "" })}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div className="student-filters">
            <select
              aria-label="Filter by class"
              value={filters.classId}
              onChange={(e) => change({ classId: e.target.value, batchId: "" })}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name} · {sessions.find((s) => s.id === c.session_id)?.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by batch"
              value={filters.batchId}
              onChange={(e) => change({ batchId: e.target.value })}
            >
              <option value="">All batches</option>
              {batches
                .filter(
                  (b) => !filters.classId || b.class_id === filters.classId,
                )
                .map((b) => (
                  <option value={b.id} key={b.id}>
                    {names.get(b.id)}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <ReadStatus state={roster} />
        {current &&
          (current.rows.length ? (
            <StudentList
              pagedStudents={current.rows}
              batchMap={batchMap}
              statusFilter={
                filters.active === false
                  ? "inactive"
                  : filters.active
                    ? "active"
                    : "all"
              }
              view={(s) => select({ id: s.id, edit: false })}
              edit={
                canEdit ? (s) => select({ id: s.id, edit: true }) : undefined
              }
            />
          ) : (
            <div className="sm-empty">
              <p>No students found.</p>
              <button
                className="sm-btn sm-btn--secondary"
                onClick={() => change(defaults)}
              >
                Reset filters
              </button>
            </div>
          ))}
        {(cursor || next) && (
          <div className="sm-pagination">
            <button
              className="sm-btn sm-btn--secondary"
              disabled={!cursor || roster.loading}
              onClick={() => page(pages.slice(0, -1))}
            >
              Previous
            </button>
            <span>Page {pages.length + 1}</span>
            <button
              className="sm-btn sm-btn--secondary"
              disabled={!next}
              onClick={() => next && page([...pages, next])}
            >
              Next
            </button>
          </div>
        )}
      </section>
      {selection && !person && (
        <StudentDialog label="Student profile" close={close}>
          <ReadStatus state={profile} />
          <button className="sm-btn sm-btn--secondary" onClick={close}>
            Close
          </button>
        </StudentDialog>
      )}
      {(creating || edit) && writable ? (
        <StudentDialog drawer label={edit ? "Edit student" : "Admission"}>
          <AdmissionDrawer
            mode={edit ? "edit" : "create"}
            student={edit}
            institutePrefix=""
            batches={options}
            classRecords={edit ? classes : open}
            batchRecords={edit ? batches : destinations}
            sessionRecords={sessions}
            existingStudents={[]}
            activeCount={used}
            planLimit={limit}
            live={{
              onBatch: choose,
              onMobile: setMobile,
              matches: shared.data ?? [],
              batchFull,
              checking:
                catalog.loading ||
                Boolean(
                  batch &&
                  (!seats.data || !destinations.some((b) => b.id === batch)),
                ),
              seatInfo: !edit && batch && (
                <>
                  <ReadStatus state={seats} />
                  {!destinations.some((b) => b.id === batch) && (
                    <p role="alert">Select another active batch.</p>
                  )}
                  {seats.data && (
                    <p role="status">
                      {batchFull
                        ? "Batch full"
                        : seats.data.batch_capacity == null
                          ? "No batch limit"
                          : seats.data.active_count +
                            " / " +
                            seats.data.batch_capacity +
                            " active"}
                    </p>
                  )}
                </>
              ),
            }}
            onSave={(draft) =>
              writer.execute(
                profileIntent(draft, edit),
                edit ? undefined : draft,
              )
            }
            onClose={close}
          />
        </StudentDialog>
      ) : (
        person &&
        profile.data && (
          <StudentDialog drawer label="Student details">
            <StudentProfile
              student={{
                ...person,
                history: history(profile.data.events, names),
              }}
              batch={batchMap.get(person.batch_id)}
              siblings={[]}
              institutePrefix=""
              role={fullProfile ? "admin" : "accountant"}
              activeCount={used}
              planLimit={limit}
              suspended={writer.busy || moving}
              live={{ readOnly: !writable, onRestore: () => move(true) }}
              onEdit={() => select({ id: person.id, edit: true })}
              onDeactivate={(_, date, reason) => {
                const standard = DEACTIVATION_REASONS.some((r) => r === reason);
                void writer.execute(
                  transition("deactivate_student", person, date, {
                    p_reason_code: standard ? reason : "Other",
                    p_reason_note: standard ? undefined : reason,
                  }),
                );
              }}
              onReactivate={() => move(true)}
              onTransfer={() => move(true)}
              onSelectStudent={(s) => select({ id: s.id, edit: false })}
              onClose={close}
            />
          </StudentDialog>
        )
      )}
      {moving && person && canEdit && (
        <MoveStudent
          student={person}
          api={api}
          close={() => move(false)}
          full={full}
          options={options.filter(
            (b) =>
              (!person.active || person.batch_id !== b.id) &&
              destinations.some((d) => d.id === b.id),
          )}
          save={(intent) => void writer.execute(intent)}
        />
      )}
      {writer.prompt}
    </div>
  );
}
