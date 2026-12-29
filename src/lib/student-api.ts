import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AcademicSession,
  BatchRecord,
  ClassProgram,
} from "./classes-types";
import {
  studentToDraft,
  todayInKolkata,
  type StudentDraft,
  type StudentRecord,
  type EnrollmentEvent,
} from "./student-types";

export const studentsEnabled =
  process.env.NEXT_PUBLIC_STUDENTS_ENABLED === "true";
export const pageSize = 25;
export type Person = StudentRecord & { version: number; institute_id: string };
export type Row = Pick<
  StudentRecord,
  | "id"
  | "student_id"
  | "name"
  | "guardian_name"
  | "mobile"
  | "batch_id"
  | "active"
  | "admitted_on"
  | "deactivated_on"
  | "admission_number"
  | "roll_number"
> & { batch_name: string; class_name: string };
export type Counts = {
  active_count: number;
  inactive_count: number;
  student_limit: number;
  batch_capacity: number | null;
};
export type Filters = {
  active: boolean | null;
  classId: string;
  batchId: string;
  query: string;
};
export type Match = Pick<
  Row,
  | "name"
  | "guardian_name"
  | "student_id"
  | "active"
  | "id"
  | "mobile"
  | "batch_id"
> & { match_kind: "shared_mobile" | "probable_duplicate" };
export type Operation =
  | "admit_student"
  | "update_student_profile"
  | "transfer_student_batch"
  | "deactivate_student"
  | "reactivate_student";
export type Intent = { operation: Operation; args: Record<string, unknown> };
export type Result = { student: Person; event_id: number; replayed: boolean };
type Change =
  | { p_target_batch_id: string; p_reason?: string; p_reason_note?: string }
  | { p_reason_code: string; p_reason_note?: string };
export function transition(
  operation: Exclude<Operation, "admit_student" | "update_student_profile">,
  student: Person,
  date: string,
  change: Change,
): Intent {
  return {
    operation,
    args: {
      p_student_id: student.id,
      p_expected_version: student.version,
      p_effective_date: date,
      ...change,
    },
  };
}

const optional = [
  "guardian_relation",
  "father_name",
  "mother_name",
  "alternate_mobile",
  "admission_number",
  "roll_number",
  "date_of_birth",
  "gender",
  "previous_school",
  "address",
  "remarks",
] as const;
export function profileIntent(
  draft: StudentDraft,
  student?: Person,
  confirmed = false,
): Intent {
  const old = student && studentToDraft(student);
  const args: Record<string, unknown> = {
    p_name: draft.name,
    p_guardian_name: draft.guardian_name,
    p_mobile: draft.mobile,
    p_admitted_on: draft.admitted_on,
  };
  const clear: string[] = [];
  for (const key of optional) {
    const value = draft[key].trim();
    if (old && old[key] === value) continue;
    if (value) args["p_" + key] = value;
    else if (old?.[key]) clear.push(key);
  }
  if (
    !old ||
    old.whatsapp_same !== draft.whatsapp_same ||
    (!draft.whatsapp_same && old.whatsapp_mobile !== draft.whatsapp_mobile)
  ) {
    args.p_whatsapp_same = draft.whatsapp_same;
    if (!draft.whatsapp_same) args.p_whatsapp_mobile = draft.whatsapp_mobile;
  }
  if (student)
    return {
      operation: "update_student_profile",
      args: {
        ...args,
        p_student_id: student.id,
        p_expected_version: student.version,
        p_clear_fields: clear,
      },
    };
  return {
    operation: "admit_student",
    args: {
      ...args,
      p_batch_id: draft.batch_id,
      p_confirm_duplicate: confirmed,
    },
  };
}

export function problem(error: unknown) {
  const code = (error as { code?: string })?.code;
  switch (code) {
    case "42501":
    case "PGRST301":
    case "PGRST303":
      return {
        kind: "denied",
        message:
          "Access unavailable. Check your membership and subscription, then sign in again.",
      };
    case "P0001":
      return {
        kind: "duplicate",
        message:
          "A matching student exists. Confirm only for a separate admission.",
      };
    case "40001":
      if (!/could not serialize/i.test((error as Error).message))
        return {
          kind: "stale",
          message:
            "This student changed. Review the latest profile before editing again.",
        };
      break;
    case "P0002":
      return {
        kind: "missing",
        message: "This record is unavailable. Refresh the directory.",
      };
    case "23505":
    case "22023":
      return {
        kind: "invalid",
        message:
          "Check the details and refresh the directory before a new submission.",
      };
    case "23514":
    case "23503":
    case "23502":
      return {
        kind: "invalid",
        message:
          "Check the dates, student details and available seats. The batch or plan may have changed.",
      };
    case "PGRST202":
    case "PGRST205":
    case "42883":
      return {
        kind: "missing",
        message: "Student management is unavailable on this server.",
      };
  }
  return {
    kind: "retry",
    message:
      "Could not confirm the result. Retry the same request before starting a new one.",
  };
}
export function eligible(session: AcademicSession, today = todayInKolkata()) {
  return (
    session.status === "active" &&
    (session.kind === "ongoing" ||
      Boolean(
        session.starts_on &&
        session.ends_on &&
        session.starts_on <= today &&
        session.ends_on >= today,
      ))
  );
}
const actions = {
  baseline: "Baseline",
  admitted: "Admitted",
  updated: "Updated",
  transferred: "Transferred",
  deactivated: "Deactivated",
  reactivated: "Reactivated",
} as const;
export type HistoryRow = {
  id: number;
  event_type: keyof typeof actions;
  effective_date: string | null;
  reason_note: string | null;
  reason_code: string | null;
  from_batch_id: string | null;
  to_batch_id: string | null;
  actor_id: string | null;
};
export function history(
  rows: HistoryRow[],
  names: Map<string, string>,
): EnrollmentEvent[] {
  return rows.map((e) => ({
    id: String(e.id),
    date: e.effective_date ?? "",
    action: actions[e.event_type],
    note: [
      e.event_type === "transferred" && names.get(e.from_batch_id ?? ""),
      e.to_batch_id && names.get(e.to_batch_id),
      e.event_type === "deactivated" && e.reason_code,
      e.reason_note,
    ]
      .filter(Boolean)
      .join(" · "),
    actor: e.actor_id ?? "",
  }));
}
function unavailable(): never {
  throw { code: "42501" };
}
export function studentApi(db: SupabaseClient, tenant: string) {
  async function rpc<T>(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const request = db.rpc(name, { ...args, p_institute_id: tenant });
    const { data, error } = await request.abortSignal(
      signal ?? AbortSignal.timeout(20000),
    );
    if (error) throw error;
    return data as T;
  }
  async function counts(signal: AbortSignal, batch?: string) {
    const rows = await rpc<Counts[]>(
      "student_counts",
      { p_batch_id: batch || null },
      signal,
    );
    if (
      rows?.length !== 1 ||
      ![
        rows[0].active_count,
        rows[0].inactive_count,
        rows[0].student_limit,
      ].every(Number.isSafeInteger)
    )
      unavailable();
    return rows[0];
  }
  async function hierarchy(signal: AbortSignal) {
    async function list<T>(table: string, fields: string) {
      const all: T[] = [];
      for (let start = 0; ; start += 500) {
        const { data, error } = await db
          .from(table)
          .select(fields)
          .eq("institute_id", tenant)
          .order("id")
          .range(start, start + 499)
          .abortSignal(signal);
        if (error) throw error;
        all.push(...(data as unknown as T[]));
        if (data.length < 500) return all;
      }
    }
    const [sessions, classes, batches, term] = await Promise.all([
      list<AcademicSession>(
        "academic_sessions",
        "id,name,kind,status,starts_on,ends_on",
      ),
      list<ClassProgram>("classes", "id,session_id,name,status,created_at"),
      list<BatchRecord>(
        "batches",
        "id,session_id,class_id,name,status,is_default,capacity,created_at",
      ),
      db
        .from("institute_subscriptions")
        .select("status,starts_at,expires_at")
        .eq("institute_id", tenant)
        .abortSignal(signal)
        .maybeSingle(),
    ]);
    if (term.error) throw term.error;
    if (!term.data) unavailable();
    const now = Date.now();
    const writable =
      term.data.status === "active" &&
      Date.parse(term.data.starts_at) <= now &&
      (!term.data.expires_at || Date.parse(term.data.expires_at) > now);
    const bySession = new Map(sessions.map((s) => [s.id, s]));
    const byClass = new Map(classes.map((c) => [c.id, c]));
    const today = todayInKolkata();
    const open = classes.filter((c) => {
      const session = bySession.get(c.session_id);
      return c.status === "active" && session && eligible(session, today);
    });
    const openClasses = new Set(open.map((c) => c.id));
    const destinations = batches.filter(
      (b) =>
        b.status === "active" &&
        openClasses.has(b.class_id) &&
        byClass.get(b.class_id)?.session_id === b.session_id,
    );
    const options = batches.map((b) => {
      const className = byClass.get(b.class_id)?.name ?? "";
      const sessionName = bySession.get(b.session_id)?.name ?? "";
      return {
        id: b.id,
        name: b.name,
        className,
        sessionName,
        label: [className, b.name, sessionName].filter(Boolean).join(" · "),
      };
    });
    return {
      sessions,
      classes,
      batches,
      open,
      destinations,
      options,
      writable,
    };
  }
  return {
    counts,
    hierarchy,
    async search(filters: Filters, cursor: string | null, signal: AbortSignal) {
      const rows = await rpc<Row[]>(
        "search_students",
        {
          p_active: filters.active,
          p_class_id: filters.classId || null,
          p_batch_id: filters.batchId || null,
          p_query: filters.query.trim() || null,
          p_after_id: cursor,
          p_limit: pageSize + 1,
        },
        signal,
      );
      if (!Array.isArray(rows)) unavailable();
      return {
        rows: rows.slice(0, pageSize),
        next: rows.length > pageSize ? rows[pageSize - 1].id : null,
      };
    },
    async profile(id: string, signal: AbortSignal) {
      const data = await rpc<{ student: Person; events: HistoryRow[] } | null>(
        "get_student_profile",
        { p_student_id: id },
        signal,
      );
      if (
        !data ||
        data.student.id !== id ||
        data.student.institute_id !== tenant ||
        !Number.isSafeInteger(data.student.version)
      )
        throw { code: "P0002" };
      return data;
    },
    duplicates: (
      draft: Pick<StudentDraft, "name" | "mobile">,
      signal?: AbortSignal,
    ) =>
      rpc<Match[]>(
        "check_student_duplicates",
        {
          p_name: draft.name,
          p_mobile: draft.mobile,
        },
        signal,
      ),
    prepare(intent: Intent) {
      // A single closure owns the canonical request until a definitive answer.
      const payload = { ...intent.args, p_request_key: crypto.randomUUID() };
      return async () => {
        const data = await rpc<Result>(intent.operation, payload);
        if (
          !data?.student?.id ||
          data.student.institute_id !== tenant ||
          !data.event_id
        )
          throw Error("Unconfirmed write");
        return data;
      };
    },
  };
}
export type StudentApi = ReturnType<typeof studentApi>;
