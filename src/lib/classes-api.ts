import type { SupabaseClient } from "@supabase/supabase-js";
import type { Weekday } from "./classes-types";

// Feature flag: stays OFF by default until hosted staging verifies migration 20261226000500.
export const classesEnabled =
  process.env.NEXT_PUBLIC_CLASSES_ENABLED === "true";

// Bounded keyset pagination for per-batch occupancy (prevents N+1 per-batch requests
// and avoids silent PostgREST 1,000-row truncation).
export const OCCUPANCY_PAGE_SIZE = 1000;
export const MAX_OCCUPANCY_PAGES = 10;
// Pre-count + bounded scan + post-count retry limit when concurrent writes shift totals.
export const MAX_CONSISTENCY_ATTEMPTS = 2;

export type StudentCountsRow = {
  active_count: number;
  inactive_count: number;
  student_limit: number | null;
  batch_capacity: number | null;
};

export type CountsSource = "student_counts" | "fallback" | "unavailable";

export function parsePgCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isSafeInteger(n)) return n;
  }
  return 0;
}

export function isMissingFunctionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const msg = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return (
    code === "42883" ||
    code === "PGRST202" ||
    msg.includes("could not find the function")
  );
}

export type DbSession = {
  institute_id: string;
  id: string;
  name: string;
  kind: "dated" | "ongoing";
  starts_on: string | null;
  ends_on: string | null;
  status: "active" | "archived";
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DbClass = {
  institute_id: string;
  id: string;
  session_id: string;
  name: string;
  description: string | null;
  monthly_fee_paise: number | null;
  status: "active" | "archived";
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DbBatch = {
  institute_id: string;
  id: string;
  session_id: string;
  class_id: string;
  name: string;
  is_default: boolean;
  days: Weekday[] | null;
  start_time: string | null;
  end_time: string | null;
  capacity: number | null;
  monthly_fee_paise: number | null;
  status: "active" | "archived";
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DbSubscriptionTerm = {
  institute_id: string;
  plan_code: string;
  billing_interval: string;
  status: "active" | "suspended" | "expired";
  starts_at: string;
  expires_at: string | null;
};

export type ClassesWorkspaceData = {
  subscription: DbSubscriptionTerm | null;
  sessions: DbSession[];
  classes: DbClass[];
  batches: DbBatch[];
  // Active student count per batch_id (keyset-paginated read of id,batch_id — no N+1 per batch).
  activeByBatch: Record<string, number>;
  activeStudentTotal: number | null;
  inactiveStudentTotal: number | null;
  studentLimit: number | null;
  // False if student_counts returned no row or bounded scan stopped before reaching total.
  batchCountsComplete: boolean;
  countsSource: CountsSource;
};

export type ClassesErrorKind =
  | "missing_migration"
  | "permission_denied"
  | "duplicate_name"
  | "validation"
  | "not_found"
  | "network"
  | "unknown";

export type ClassesError = {
  kind: ClassesErrorKind;
  message: string;
  code?: string;
};

type PgLikeError = {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
  status?: number;
};

export function mapClassesDbError(err: unknown): ClassesError {
  if (!err || typeof err !== "object") {
    return {
      kind: "unknown",
      message:
        "Something went wrong while contacting the database. Please try again.",
    };
  }
  const e = err as PgLikeError;
  const code = typeof e.code === "string" ? e.code : undefined;
  const raw = typeof e.message === "string" ? e.message : "";
  const lower = raw.toLowerCase();

  // Missing Phase 05B.1 migration objects on hosted project.
  if (
    code === "42P01" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST205" ||
    lower.includes("could not find the table") ||
    lower.includes("could not find the function") ||
    lower.includes('relation "public.classes" does not exist')
  ) {
    return {
      kind: "missing_migration",
      code,
      message:
        "Classes & batches database tables are not enabled on this environment yet. Apply the approved database migration before activating this feature.",
    };
  }

  if (
    code === "42501" ||
    e.status === 401 ||
    e.status === 403 ||
    lower.includes("access denied")
  ) {
    return {
      kind: "permission_denied",
      code,
      message:
        "You don’t have permission for this change, or your institute subscription is currently read-only.",
    };
  }

  if (code === "23505") {
    if (lower.includes("default")) {
      return {
        kind: "duplicate_name",
        code,
        message: "Only one active default batch is allowed per class.",
      };
    }
    return {
      kind: "duplicate_name",
      code,
      message:
        "A record with this name already exists here. Choose a distinct name.",
    };
  }

  if (code === "P0002") {
    return {
      kind: "not_found",
      code,
      message:
        "This record could not be found. Refresh the workspace and try again.",
    };
  }

  if (code === "23514" || code === "22023" || code === "23503") {
    if (lower.includes("active students")) {
      return {
        kind: "validation",
        code,
        message: raw || "Cannot archive while active students are enrolled.",
      };
    }
    if (lower.includes("capacity cannot be less")) {
      return {
        kind: "validation",
        code,
        message: raw,
      };
    }
    if (lower.includes("archived")) {
      return {
        kind: "validation",
        code,
        message:
          raw ||
          "Parent session or class is archived. Restore the parent first.",
      };
    }
    if (lower.includes("dates outside today")) {
      return {
        kind: "validation",
        code,
        message:
          "Cannot move session dates outside today while active students are enrolled.",
      };
    }
    return {
      kind: "validation",
      code,
      message: raw || "Please check the entered details and try again.",
    };
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("aborted") ||
    e.status === 0
  ) {
    return {
      kind: "network",
      code,
      message:
        "Network issue while connecting. Check your connection and retry.",
    };
  }

  return {
    kind: "unknown",
    code,
    message: raw || "Could not complete this request. Please retry.",
  };
}

// UI-only mirror of fee_private.current_term; server remains authoritative.
export function isTermWritable(
  sub: DbSubscriptionTerm | null,
  nowMs: number = Date.now(),
): boolean {
  if (!sub || sub.status !== "active") return false;
  const startsMs = Date.parse(sub.starts_at);
  if (Number.isNaN(startsMs) || nowMs < startsMs) return false;
  if (sub.expires_at === null) return true;
  const expiresMs = Date.parse(sub.expires_at);
  if (Number.isNaN(expiresMs)) return false;
  return nowMs < expiresMs;
}

export function deriveSessionState(
  session: Pick<DbSession, "kind" | "status" | "starts_on" | "ends_on">,
  todayIso: string,
): "active" | "upcoming" | "ended" | "archived" {
  if (session.status === "archived") return "archived";
  if (session.kind === "ongoing") return "active";
  if (session.starts_on && todayIso < session.starts_on) return "upcoming";
  if (session.ends_on && todayIso > session.ends_on) return "ended";
  return "active";
}

export function countActiveStudentsByBatch(
  rows: { batch_id: string }[],
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.batch_id] = (map[row.batch_id] ?? 0) + 1;
  }
  return map;
}

export function formatDbTime(t: string | null): string {
  if (!t) return "";
  return t.slice(0, 5); // "HH:MM:SS" -> "HH:MM"
}

export async function fetchBatchStudentCount(
  db: SupabaseClient,
  instituteId: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<StudentCountsRow | null> {
  const query = db.rpc("student_counts", {
    p_institute_id: instituteId,
    p_batch_id: batchId,
  });
  const { data, error } = signal
    ? await query.abortSignal(signal)
    : await query;
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  return {
    active_count: parsePgCount(r.active_count),
    inactive_count: parsePgCount(r.inactive_count),
    student_limit: typeof r.student_limit === "number" ? r.student_limit : null,
    batch_capacity:
      typeof r.batch_capacity === "number" ? r.batch_capacity : null,
  };
}

type ScanStopReason =
  "reached_target" | "empty_page" | "max_pages" | "bad_cursor";

type ScanResult = {
  activeByBatch: Record<string, number>;
  rowsSeen: number;
  stoppedReason: ScanStopReason;
};

async function scanActiveStudentsOnce(
  db: SupabaseClient,
  instituteId: string,
  expectedActiveTotal: number | null,
  signal: AbortSignal,
): Promise<ScanResult> {
  const activeByBatch: Record<string, number> = {};
  let rowsSeen = 0;
  let lastId: string | null = null;

  for (let page = 0; page < MAX_OCCUPANCY_PAGES; page++) {
    let q = db
      .from("students")
      .select("id,batch_id")
      .eq("institute_id", instituteId)
      .eq("active", true)
      .order("id", { ascending: true })
      .limit(OCCUPANCY_PAGE_SIZE);
    if (lastId) q = q.gt("id", lastId);
    const res = await q.abortSignal(signal).throwOnError();
    const rows = (res.data ?? []) as { id?: string; batch_id: string }[];

    if (rows.length === 0) {
      return { activeByBatch, rowsSeen, stoppedReason: "empty_page" };
    }

    for (const row of rows) {
      activeByBatch[row.batch_id] = (activeByBatch[row.batch_id] ?? 0) + 1;
    }
    rowsSeen += rows.length;

    if (expectedActiveTotal !== null && rowsSeen >= expectedActiveTotal) {
      return { activeByBatch, rowsSeen, stoppedReason: "reached_target" };
    }

    const nextCursor = rows[rows.length - 1]?.id;
    if (!nextCursor || nextCursor === lastId) {
      return { activeByBatch, rowsSeen, stoppedReason: "bad_cursor" };
    }
    lastId = nextCursor;
  }

  return { activeByBatch, rowsSeen, stoppedReason: "max_pages" };
}

async function fetchInstituteStudentCounts(
  db: SupabaseClient,
  instituteId: string,
  signal: AbortSignal,
): Promise<StudentCountsRow | null> {
  const res = await db
    .rpc("student_counts", { p_institute_id: instituteId })
    .abortSignal(signal);
  if (res.error) throw res.error;
  const raw = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    active_count: parsePgCount(r.active_count),
    inactive_count: parsePgCount(r.inactive_count),
    student_limit: typeof r.student_limit === "number" ? r.student_limit : null,
    batch_capacity:
      typeof r.batch_capacity === "number" ? r.batch_capacity : null,
  };
}

/**
 * Loads institute hierarchy and occupancy.
 *
 * Consistency note:
 * PostgREST executes `student_counts` and paginated `students` reads as separate
 * statements (not a single MVCC snapshot). We bracket the bounded keyset scan with
 * pre- and post-`student_counts` calls and retry once if totals disagree or shift.
 * If counts still cannot be reconciled, `batchCountsComplete` is returned `false`
 * with an empty `activeByBatch` map so partial/truncated counts are never shown as
 * exact. Note that concurrent batch transfers preserve the total active count while
 * moving one student between batches, so individual batch displays can temporarily
 * lag until refresh; database RPCs and triggers remain authoritative for capacity
 * and archive rules.
 */
export async function fetchClassesWorkspace(
  db: SupabaseClient,
  instituteId: string,
  signal: AbortSignal,
): Promise<ClassesWorkspaceData> {
  const [subRes, sesRes, clsRes, batRes, countsRes] = await Promise.all([
    db
      .from("institute_subscriptions")
      .select(
        "institute_id,plan_code,billing_interval,status,starts_at,expires_at",
      )
      .eq("institute_id", instituteId)
      .abortSignal(signal)
      .maybeSingle()
      .throwOnError(),
    db
      .from("academic_sessions")
      .select(
        "institute_id,id,name,kind,starts_on,ends_on,status,archived_at,created_at,updated_at",
      )
      .eq("institute_id", instituteId)
      .order("created_at", { ascending: false })
      .abortSignal(signal)
      .throwOnError(),
    db
      .from("classes")
      .select(
        "institute_id,id,session_id,name,description,monthly_fee_paise,status,archived_at,created_at,updated_at",
      )
      .eq("institute_id", instituteId)
      .order("name", { ascending: true })
      .abortSignal(signal)
      .throwOnError(),
    db
      .from("batches")
      .select(
        "institute_id,id,session_id,class_id,name,is_default,days,start_time,end_time,capacity,monthly_fee_paise,status,archived_at,created_at,updated_at",
      )
      .eq("institute_id", instituteId)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true })
      .abortSignal(signal)
      .throwOnError(),
    db
      .rpc("student_counts", { p_institute_id: instituteId })
      .abortSignal(signal),
  ]);

  const subscription = (subRes.data as DbSubscriptionTerm | null) ?? null;

  let activeStudentTotal: number | null = null;
  let inactiveStudentTotal: number | null = null;
  let studentLimit: number | null = null;
  let countsSource: CountsSource = "student_counts";

  if (countsRes.error) {
    if (isMissingFunctionError(countsRes.error)) {
      // Pre-00600 environment (only 00500 applied): read plan limit separately.
      countsSource = "fallback";
      if (subscription?.plan_code) {
        const planRes = await db
          .from("subscription_plans")
          .select("student_limit")
          .eq("code", subscription.plan_code)
          .abortSignal(signal)
          .maybeSingle();
        if (planRes.data && typeof planRes.data.student_limit === "number") {
          studentLimit = planRes.data.student_limit;
        }
      }
    } else {
      throw countsRes.error;
    }
  } else {
    const raw = Array.isArray(countsRes.data)
      ? countsRes.data[0]
      : countsRes.data;
    if (!raw || typeof raw !== "object") {
      // Per docs/student-rpc.md: no row means unavailable (e.g. suspended/foreign/no term).
      countsSource = "unavailable";
    } else {
      const r = raw as Record<string, unknown>;
      activeStudentTotal = parsePgCount(r.active_count);
      inactiveStudentTotal = parsePgCount(r.inactive_count);
      studentLimit =
        typeof r.student_limit === "number" ? r.student_limit : null;
    }
  }

  let activeByBatch: Record<string, number> = {};
  let batchCountsComplete = false;

  if (countsSource === "unavailable") {
    activeByBatch = {};
    batchCountsComplete = false;
  } else if (countsSource === "fallback") {
    const scan = await scanActiveStudentsOnce(db, instituteId, null, signal);
    if (scan.stoppedReason === "empty_page") {
      activeByBatch = scan.activeByBatch;
      activeStudentTotal = scan.rowsSeen;
      batchCountsComplete = true;
    } else {
      // Never present truncated fallback totals as exact.
      activeByBatch = {};
      activeStudentTotal = null;
      batchCountsComplete = false;
    }
  } else if (activeStudentTotal === 0) {
    activeByBatch = {};
    batchCountsComplete = true;
  } else {
    const maxKnownRows = MAX_OCCUPANCY_PAGES * OCCUPANCY_PAGE_SIZE;
    let beforeTotal = activeStudentTotal ?? 0;

    for (let attempt = 0; attempt < MAX_CONSISTENCY_ATTEMPTS; attempt++) {
      // Skip scanning if authoritative count already exceeds the bounded scan ceiling.
      if (beforeTotal > maxKnownRows) {
        activeByBatch = {};
        batchCountsComplete = false;
        break;
      }

      const scan = await scanActiveStudentsOnce(
        db,
        instituteId,
        beforeTotal,
        signal,
      );

      // Scan ceiling or invalid cursor cannot be resolved by rescanning the same cap.
      if (
        scan.stoppedReason === "max_pages" ||
        scan.stoppedReason === "bad_cursor"
      ) {
        activeByBatch = {};
        batchCountsComplete = false;
        break;
      }

      const afterCounts = await fetchInstituteStudentCounts(
        db,
        instituteId,
        signal,
      );
      if (!afterCounts) {
        countsSource = "unavailable";
        activeStudentTotal = null;
        inactiveStudentTotal = null;
        activeByBatch = {};
        batchCountsComplete = false;
        break;
      }

      activeStudentTotal = afterCounts.active_count;
      inactiveStudentTotal = afterCounts.inactive_count;
      studentLimit = afterCounts.student_limit;

      if (
        beforeTotal === afterCounts.active_count &&
        scan.rowsSeen === afterCounts.active_count
      ) {
        activeByBatch = scan.activeByBatch;
        batchCountsComplete = true;
        break;
      }

      // Totals shifted or scan returned unexpected count — clear partial map and retry once.
      activeByBatch = {};
      batchCountsComplete = false;
      beforeTotal = afterCounts.active_count;
      if (beforeTotal === 0) {
        batchCountsComplete = true;
        break;
      }
    }
  }

  return {
    subscription,
    sessions: (sesRes.data ?? []) as DbSession[],
    classes: (clsRes.data ?? []) as DbClass[],
    batches: (batRes.data ?? []) as DbBatch[],
    activeByBatch,
    activeStudentTotal,
    inactiveStudentTotal,
    studentLimit,
    batchCountsComplete,
    countsSource,
  };
}

// ---------------------------------------------------------------------------
// Exact Phase 05B.1 RPC wrappers (matching 20261226000500_classes_batches_foundation.sql)
// Every edit sends ALL arguments including explicit nulls so clearing optional values works.
// ---------------------------------------------------------------------------

export async function rpcCreateSession(
  db: SupabaseClient,
  instituteId: string,
  input: {
    name: string;
    kind: "dated" | "ongoing";
    startsOn: string | null;
    endsOn: string | null;
  },
): Promise<DbSession> {
  const { data, error } = await db.rpc("create_session", {
    p_institute_id: instituteId,
    p_name: input.name.trim(),
    p_kind: input.kind,
    p_starts_on: input.kind === "dated" ? input.startsOn : null,
    p_ends_on: input.kind === "dated" ? input.endsOn : null,
  });
  if (error) throw error;
  return data as DbSession;
}

export async function rpcUpdateSession(
  db: SupabaseClient,
  instituteId: string,
  sessionId: string,
  input: {
    name: string;
    kind: "dated" | "ongoing";
    startsOn: string | null;
    endsOn: string | null;
  },
): Promise<DbSession> {
  const { data, error } = await db.rpc("update_session", {
    p_institute_id: instituteId,
    p_session_id: sessionId,
    p_name: input.name.trim(),
    p_kind: input.kind,
    p_starts_on: input.kind === "dated" ? input.startsOn : null,
    p_ends_on: input.kind === "dated" ? input.endsOn : null,
  });
  if (error) throw error;
  return data as DbSession;
}

export async function rpcSetSessionStatus(
  db: SupabaseClient,
  instituteId: string,
  sessionId: string,
  status: "active" | "archived",
): Promise<DbSession> {
  const { data, error } = await db.rpc("set_session_status", {
    p_institute_id: instituteId,
    p_session_id: sessionId,
    p_status: status,
  });
  if (error) throw error;
  return data as DbSession;
}

export async function rpcCreateClass(
  db: SupabaseClient,
  instituteId: string,
  input: {
    sessionId: string;
    name: string;
    description: string | null;
    monthlyFeePaise: number | null;
    autoCreateBatch: boolean;
    defaultBatchName: string | null;
  },
): Promise<DbClass> {
  const { data, error } = await db.rpc("create_class", {
    p_institute_id: instituteId,
    p_session_id: input.sessionId,
    p_name: input.name.trim(),
    p_description: input.description?.trim() || null,
    p_monthly_fee_paise: input.monthlyFeePaise,
    p_auto_create_batch: input.autoCreateBatch,
    p_default_batch_name: input.autoCreateBatch
      ? input.defaultBatchName?.trim() || "Main batch"
      : null,
  });
  if (error) throw error;
  return data as DbClass;
}

export async function rpcUpdateClass(
  db: SupabaseClient,
  instituteId: string,
  classId: string,
  input: {
    name: string;
    description: string | null;
    monthlyFeePaise: number | null;
  },
): Promise<DbClass> {
  const { data, error } = await db.rpc("update_class", {
    p_institute_id: instituteId,
    p_class_id: classId,
    p_name: input.name.trim(),
    p_description: input.description?.trim() || null,
    p_monthly_fee_paise: input.monthlyFeePaise,
  });
  if (error) throw error;
  return data as DbClass;
}

export async function rpcSetClassStatus(
  db: SupabaseClient,
  instituteId: string,
  classId: string,
  status: "active" | "archived",
): Promise<DbClass> {
  const { data, error } = await db.rpc("set_class_status", {
    p_institute_id: instituteId,
    p_class_id: classId,
    p_status: status,
  });
  if (error) throw error;
  return data as DbClass;
}

export async function rpcCreateBatch(
  db: SupabaseClient,
  instituteId: string,
  input: {
    sessionId: string;
    classId: string;
    name: string;
    isDefault: boolean;
    days: Weekday[] | null;
    startTime: string | null;
    endTime: string | null;
    capacity: number | null;
    monthlyFeePaise: number | null;
  },
): Promise<DbBatch> {
  const { data, error } = await db.rpc("create_batch", {
    p_institute_id: instituteId,
    p_session_id: input.sessionId,
    p_class_id: input.classId,
    p_name: input.name.trim(),
    p_is_default: input.isDefault,
    p_days: input.days?.length ? input.days : null,
    p_start_time: input.startTime || null,
    p_end_time: input.endTime || null,
    p_capacity: input.capacity,
    p_monthly_fee_paise: input.monthlyFeePaise,
  });
  if (error) throw error;
  return data as DbBatch;
}

export async function rpcUpdateBatch(
  db: SupabaseClient,
  instituteId: string,
  batchId: string,
  input: {
    name: string;
    isDefault: boolean;
    days: Weekday[] | null;
    startTime: string | null;
    endTime: string | null;
    capacity: number | null;
    monthlyFeePaise: number | null;
  },
): Promise<DbBatch> {
  const { data, error } = await db.rpc("update_batch", {
    p_institute_id: instituteId,
    p_batch_id: batchId,
    p_name: input.name.trim(),
    p_is_default: input.isDefault,
    p_days: input.days?.length ? input.days : null,
    p_start_time: input.startTime || null,
    p_end_time: input.endTime || null,
    p_capacity: input.capacity,
    p_monthly_fee_paise: input.monthlyFeePaise,
  });
  if (error) throw error;
  return data as DbBatch;
}

export async function rpcSetBatchStatus(
  db: SupabaseClient,
  instituteId: string,
  batchId: string,
  status: "active" | "archived",
): Promise<DbBatch> {
  const { data, error } = await db.rpc("set_batch_status", {
    p_institute_id: instituteId,
    p_batch_id: batchId,
    p_status: status,
  });
  if (error) throw error;
  return data as DbBatch;
}
