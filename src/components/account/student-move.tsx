"use client";
import { useState } from "react";
import { todayInKolkata, type BatchOption } from "@/lib/student-types";
import {
  transition,
  type StudentApi,
  type Person,
  type Intent,
} from "@/lib/student-api";
import { ReadStatus, StudentDialog, useRead } from "./student-requests";

export function MoveStudent({
  student,
  options,
  api,
  close,
  save,
  full,
}: {
  student: Person;
  options: BatchOption[];
  api: StudentApi;
  close: () => void;
  save: (intent: Intent) => void;
  full: boolean;
}) {
  const [target, setTarget] = useState("");
  const [date, setDate] = useState(todayInKolkata);
  const [note, setNote] = useState("");
  const seats = useRead(target, (signal) => api.counts(signal, target));
  const { active_count: used, batch_capacity: cap } = seats.data ?? {};
  const blocked =
    !seats.data || (cap != null && used! >= cap) || (!student.active && full);
  const label = student.active ? "Transfer" : "Reactivate";
  return (
    <StudentDialog label={label + " student"} close={close}>
      <h2>{label} student</h2>
      <p>
        {student.name} · {student.student_id}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          save(
            student.active
              ? transition("transfer_student_batch", student, date, {
                  p_target_batch_id: target,
                  p_reason: note.trim(),
                })
              : transition("reactivate_student", student, date, {
                  p_target_batch_id: target,
                  p_reason_note: note.trim(),
                }),
          );
        }}
      >
        <div className="sm-field">
          <label htmlFor="move-target">Destination batch</label>
          <select
            required
            id="move-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">Choose a batch</option>
            {options.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </div>
        {!options.length && (
          <p role="alert">No eligible destination batch available.</p>
        )}
        <ReadStatus state={seats} />
        {seats.data && (
          <p role="status">
            {cap == null
              ? "No batch limit"
              : used +
                " / " +
                cap +
                " active" +
                (blocked ? " · No places available" : "")}
          </p>
        )}
        <div className="sm-field">
          <label htmlFor="move-date">Effective date</label>
          <input
            id="move-date"
            type="date"
            required
            min={student.deactivated_on || student.admitted_on}
            max={todayInKolkata()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="sm-field">
          <label htmlFor="move-note">Reason (optional)</label>
          <input
            id="move-note"
            maxLength={240}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="student-actions">
          <button
            type="button"
            onClick={close}
            className="sm-btn sm-btn--secondary"
          >
            Cancel
          </button>
          <button disabled={blocked} className="sm-btn sm-btn--primary">
            Confirm {label.toLowerCase()}
          </button>
        </div>
      </form>
    </StudentDialog>
  );
}
