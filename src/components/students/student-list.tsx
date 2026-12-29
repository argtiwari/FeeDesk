import { Eye, Pencil, Printer, EllipsisVertical } from "lucide-react";
import {
  formatDateIN,
  formatIndianMobile,
  type BatchOption,
  type StudentRecord,
} from "@/lib/student-types";
import { StudentAvatar } from "./student-avatar";
type Row = Pick<
  StudentRecord,
  | "name"
  | "id"
  | "student_id"
  | "active"
  | "admission_number"
  | "roll_number"
  | "batch_id"
  | "guardian_name"
  | "mobile"
  | "admitted_on"
  | "deactivation_reason"
  | "deactivated_on"
>;
type Action<T> = (student: T, button: HTMLButtonElement) => void;
export function StudentList<T extends Row>({
  pagedStudents,
  batchMap,
  statusFilter,
  view,
  edit,
  print,
  more,
}: {
  pagedStudents: T[];
  batchMap: ReadonlyMap<string, BatchOption>;
  statusFilter: string;
  view: Action<T>;
  edit?: Action<T>;
  print?: Action<T>;
  more?: Action<T>;
}) {
  return (
    <>
      {" "}
      <div className="sm-table-wrap">
        <table className="sm-table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Student ID</th>
              <th>Class / Batch</th>
              <th>Guardian &amp; Mobile</th>
              <th>
                {statusFilter === "inactive"
                  ? "Deactivated"
                  : statusFilter === "all"
                    ? "Status date"
                    : "Admitted"}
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
                      onClick={(e) => view?.(s, e.currentTarget)}
                    >
                      <StudentAvatar name={s.name} seed={s.student_id} />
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
                    <small className="sm-batch-class">{batch?.className}</small>
                  </td>
                  <td>
                    <span className="sm-guardian-name">{s.guardian_name}</span>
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
                        onClick={(e) => view?.(s, e.currentTarget)}
                      >
                        <Eye size={17} />
                      </button>
                      {edit && (
                        <button
                          type="button"
                          className="sm-icon-btn"
                          aria-label={`Edit ${s.name}`}
                          title="Edit student"
                          onClick={(e) => edit?.(s, e.currentTarget)}
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                      {print && (
                        <button
                          type="button"
                          className="sm-icon-btn"
                          aria-label={`Print admission form for ${s.name}`}
                          title="Print admission form"
                          onClick={(e) => print?.(s, e.currentTarget)}
                        >
                          <Printer size={16} />
                        </button>
                      )}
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
              className={"sm-student-card" + (s.active ? "" : " is-inactive")}
            >
              <button
                type="button"
                className="sm-card-main"
                aria-label={`Open profile for ${s.name} (${s.student_id})`}
                onClick={(e) => view?.(s, e.currentTarget)}
              >
                <StudentAvatar name={s.name} seed={s.student_id} size="md" />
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
                      {s.deactivated_on
                        ? "Inactive since " + formatDateIN(s.deactivated_on)
                        : "Inactive"}
                      {s.deactivation_reason && " · " + s.deactivation_reason}
                    </p>
                  )}
                </div>
              </button>
              <div
                className={
                  "sm-card-actions" +
                  (edit && more ? "" : " sm-card-actions--two")
                }
              >
                <button
                  type="button"
                  className="sm-card-action-btn"
                  onClick={(e) => view?.(s, e.currentTarget)}
                >
                  <Eye size={15} /> View profile
                </button>
                {edit && (
                  <button
                    type="button"
                    className="sm-card-action-btn"
                    onClick={(e) => edit?.(s, e.currentTarget)}
                  >
                    <Pencil size={15} /> Edit
                  </button>
                )}
                {more && (
                  <button
                    type="button"
                    className="sm-card-action-btn"
                    aria-haspopup="dialog"
                    aria-label={`More actions for ${s.name}`}
                    onClick={(e) => more?.(s, e.currentTarget)}
                  >
                    <EllipsisVertical size={15} /> More
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
