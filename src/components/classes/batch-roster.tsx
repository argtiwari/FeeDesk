"use client";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  formatBatchSchedule,
  getBatchOccupancy,
  type AcademicSession,
  type BatchRecord,
  type ClassProgram,
} from "@/lib/classes-types";
import {
  formatIndianMobile,
  type StudentRecord,
  type UserRole,
} from "@/lib/student-types";
import { StudentAvatar } from "@/components/students/student-avatar";

type Props = {
  batch: BatchRecord;
  parentClass?: ClassProgram;
  parentSession?: AcademicSession;
  students: StudentRecord[];
  role: UserRole;
  planAtCapacity: boolean;
  onAdmitHere: () => void;
  onSelectStudent: (s: StudentRecord) => void;
  onTransferStudent: (s: StudentRecord) => void;
  onClose: () => void;
  suspended?: boolean;
};

export function BatchRosterDrawer({
  batch,
  parentClass,
  parentSession,
  students,
  role,
  planAtCapacity,
  onAdmitHere,
  onSelectStudent,
  onTransferStudent,
  onClose,
  suspended = false,
}: Props) {
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    if (suspended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, suspended]);

  const occ = useMemo(
    () => getBatchOccupancy(batch, students),
    [batch, students],
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students.filter((s) => {
      if (s.batch_id !== batch.id) return false;
      if (!showInactive && !s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.student_id.toLowerCase().includes(q) ||
        s.guardian_name.toLowerCase().includes(q) ||
        s.mobile.includes(q.replace(/\D/g, ""))
      );
    });
  }, [students, batch.id, showInactive, query]);

  const isClosed =
    batch.status === "archived" ||
    parentClass?.status === "archived" ||
    parentSession?.status === "archived";
  const canAdmit = !isClosed && !occ.isFull && !planAtCapacity;

  return (
    <div
      className="sm-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sm-drawer sm-drawer--profile"
        role="dialog"
        aria-modal="true"
        aria-labelledby="roster-title"
      >
        <div className="sm-drawer-head">
          <button
            type="button"
            className="sm-icon-btn sm-mobile-back"
            aria-label="Back to classes"
            onClick={onClose}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="sm-drawer-title-wrap">
            <h2 id="roster-title">{batch.name}</h2>
            <span className="sm-drawer-sub">
              {parentClass?.name ?? "Class"} · {formatBatchSchedule(batch)}
            </span>
          </div>
          <button
            type="button"
            className="sm-icon-btn sm-desktop-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="sm-drawer-body">
          <div className="cb-roster-summary">
            <div>
              <strong>
                {occ.activeCount}
                {occ.capacity !== undefined ? ` / ${occ.capacity}` : ""}
              </strong>
              <span>
                active student{occ.activeCount === 1 ? "" : "s"}
                {isClosed
                  ? " · Admissions closed"
                  : occ.seatsLeft !== null
                    ? ` · ${occ.seatsLeft} seat${occ.seatsLeft === 1 ? "" : "s"} left`
                    : " · Unlimited seats"}
              </span>
            </div>
            <button
              type="button"
              className="sm-btn sm-btn--primary sm-btn--sm"
              disabled={!canAdmit}
              title={
                isClosed
                  ? "Admissions are closed for archived batches, classes, or sessions"
                  : occ.isFull
                    ? "Batch capacity reached"
                    : planAtCapacity
                      ? "Institute plan student limit reached"
                      : undefined
              }
              onClick={onAdmitHere}
            >
              <Plus size={15} /> Admit here
            </button>
          </div>

          <div className="cb-roster-toolbar">
            <div className="sm-search-box">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search students in this batch"
                placeholder="Search in this batch"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {occ.inactiveCount > 0 && (
              <label className="sm-confirm-check sm-inline-check">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                />
                <span>Show inactive ({occ.inactiveCount})</span>
              </label>
            )}
          </div>

          {!list.length ? (
            <div className="sm-empty cb-empty-sm">
              <Users size={26} aria-hidden="true" />
              <h3>No students in this view</h3>
              <p>
                {occ.activeCount === 0
                  ? "Admit a new student or transfer an existing active student into this batch."
                  : "Try a different search term."}
              </p>
            </div>
          ) : (
            <ul className="cb-roster-list">
              {list.map((s) => (
                <li
                  key={s.id}
                  className={s.active ? "" : "is-inactive"}
                >
                  <button
                    type="button"
                    className="cb-roster-student"
                    onClick={() => onSelectStudent(s)}
                  >
                    <StudentAvatar
                      name={s.name}
                      seed={s.student_id}
                      photoUrl={s.photo_url}
                      size="sm"
                    />
                    <span>
                      <strong>
                        {s.name}
                        {!s.active && (
                          <em className="cb-inline-inactive"> (Inactive)</em>
                        )}
                      </strong>
                      <small>
                        <span className="sm-mono">{s.student_id}</span> ·{" "}
                        {s.guardian_name} · +91 {formatIndianMobile(s.mobile)}
                      </small>
                    </span>
                  </button>
                  {role === "admin" && s.active && (
                    <button
                      type="button"
                      className="sm-btn sm-btn--secondary sm-btn--sm"
                      aria-label={`Transfer ${s.name} to another batch`}
                      onClick={() => onTransferStudent(s)}
                    >
                      <ArrowLeftRight size={14} /> Transfer
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
