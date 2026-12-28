import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_OCCUPANCY_PAGES,
  OCCUPANCY_PAGE_SIZE,
  countActiveStudentsByBatch,
  deriveSessionState,
  fetchBatchStudentCount,
  fetchClassesWorkspace,
  isTermWritable,
  mapClassesDbError,
  parsePgCount,
  rpcCreateBatch,
  rpcCreateClass,
  rpcCreateSession,
  rpcSetBatchStatus,
  rpcSetClassStatus,
  rpcSetSessionStatus,
  rpcUpdateBatch,
  rpcUpdateClass,
  rpcUpdateSession,
} from "./classes-api";

const instId = "af7c5a3d-3971-4a67-a430-e6315730c085";
const sesId = "11111111-1111-1111-1111-111111111111";
const clsId = "22222222-2222-2222-2222-222222222222";
const batId = "33333333-3333-3333-3333-333333333333";

function mockRpcClient(returnData: unknown = {}) {
  const rpc = vi.fn().mockResolvedValue({ data: returnData, error: null });
  return { rpc, db: { rpc } as unknown as SupabaseClient };
}

describe("classes-api (Phase 05B.2 real database adapter)", () => {
  it("maps PostgreSQL and PostgREST errors to safe user-friendly kinds", () => {
    expect(
      mapClassesDbError({
        code: "PGRST202",
        message: "Could not find the function",
      }).kind,
    ).toBe("missing_migration");
    expect(
      mapClassesDbError({
        code: "42P01",
        message: 'relation "public.classes" does not exist',
      }).kind,
    ).toBe("missing_migration");
    expect(
      mapClassesDbError({ code: "42501", message: "Access denied" }).kind,
    ).toBe("permission_denied");
    expect(
      mapClassesDbError({
        code: "23505",
        message:
          "duplicate key value violates unique constraint classes_unique_name",
      }).kind,
    ).toBe("duplicate_name");
    expect(
      mapClassesDbError({
        code: "23505",
        message: "batches_one_active_default",
      }).message,
    ).toContain("default batch");
    expect(
      mapClassesDbError({
        code: "23514",
        message: "Capacity cannot be less than 5 currently active students",
      }).kind,
    ).toBe("validation");
    expect(
      mapClassesDbError({ code: "P0002", message: "Batch not found" }).kind,
    ).toBe("not_found");
    expect(mapClassesDbError({ message: "Failed to fetch" }).kind).toBe(
      "network",
    );
  });

  it("evaluates subscription term writability consistently with server rules", () => {
    const now = Date.parse("2026-12-28T10:00:00Z");
    expect(isTermWritable(null, now)).toBe(false);
    expect(
      isTermWritable(
        {
          institute_id: instId,
          plan_code: "free",
          billing_interval: "free",
          status: "active",
          starts_at: "2026-01-01T00:00:00Z",
          expires_at: null,
        },
        now,
      ),
    ).toBe(true);
    expect(
      isTermWritable(
        {
          institute_id: instId,
          plan_code: "starter",
          billing_interval: "monthly",
          status: "active",
          starts_at: "2026-12-01T00:00:00Z",
          expires_at: "2026-12-27T00:00:00Z",
        },
        now,
      ),
    ).toBe(false);
    expect(
      isTermWritable(
        {
          institute_id: instId,
          plan_code: "starter",
          billing_interval: "monthly",
          status: "active",
          starts_at: "2026-12-29T00:00:00Z",
          expires_at: "2027-01-29T00:00:00Z",
        },
        now,
      ),
    ).toBe(false);
    expect(
      isTermWritable(
        {
          institute_id: instId,
          plan_code: "free",
          billing_interval: "free",
          status: "suspended",
          starts_at: "2026-01-01T00:00:00Z",
          expires_at: null,
        },
        now,
      ),
    ).toBe(false);
  });

  it("derives dated, ongoing, upcoming, ended and archived session states", () => {
    expect(
      deriveSessionState(
        { kind: "ongoing", status: "active", starts_on: null, ends_on: null },
        "2026-12-28",
      ),
    ).toBe("active");
    expect(
      deriveSessionState(
        {
          kind: "dated",
          status: "active",
          starts_on: "2027-04-01",
          ends_on: "2028-03-31",
        },
        "2026-12-28",
      ),
    ).toBe("upcoming");
    expect(
      deriveSessionState(
        {
          kind: "dated",
          status: "active",
          starts_on: "2026-04-01",
          ends_on: "2027-03-31",
        },
        "2026-12-28",
      ),
    ).toBe("active");
    expect(
      deriveSessionState(
        {
          kind: "dated",
          status: "active",
          starts_on: "2025-04-01",
          ends_on: "2026-03-31",
        },
        "2026-12-28",
      ),
    ).toBe("ended");
    expect(
      deriveSessionState(
        { kind: "ongoing", status: "archived", starts_on: null, ends_on: null },
        "2026-12-28",
      ),
    ).toBe("archived");
  });

  it("counts active students per batch accurately", () => {
    expect(
      countActiveStudentsByBatch([
        { batch_id: batId },
        { batch_id: batId },
        { batch_id: "other" },
      ]),
    ).toEqual({ [batId]: 2, other: 1 });
  });

  it("calls all 9 Phase 05B.1 RPCs with exact parameter names and explicit nulls", async () => {
    const { rpc, db } = mockRpcClient();
    await rpcCreateSession(db, instId, {
      name: " 2026–27 ",
      kind: "ongoing",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    expect(rpc).toHaveBeenLastCalledWith("create_session", {
      p_institute_id: instId,
      p_name: "2026–27",
      p_kind: "ongoing",
      p_starts_on: null,
      p_ends_on: null,
    });

    await rpcUpdateSession(db, instId, sesId, {
      name: "Academic 2026–27",
      kind: "dated",
      startsOn: "2026-04-01",
      endsOn: "2027-03-31",
    });
    expect(rpc).toHaveBeenLastCalledWith("update_session", {
      p_institute_id: instId,
      p_session_id: sesId,
      p_name: "Academic 2026–27",
      p_kind: "dated",
      p_starts_on: "2026-04-01",
      p_ends_on: "2027-03-31",
    });

    await rpcSetSessionStatus(db, instId, sesId, "archived");
    expect(rpc).toHaveBeenLastCalledWith("set_session_status", {
      p_institute_id: instId,
      p_session_id: sesId,
      p_status: "archived",
    });

    await rpcCreateClass(db, instId, {
      sessionId: sesId,
      name: "  Class 10  ",
      description: " ",
      monthlyFeePaise: 150000,
      autoCreateBatch: true,
      defaultBatchName: "",
    });
    expect(rpc).toHaveBeenLastCalledWith("create_class", {
      p_institute_id: instId,
      p_session_id: sesId,
      p_name: "Class 10",
      p_description: null,
      p_monthly_fee_paise: 150000,
      p_auto_create_batch: true,
      p_default_batch_name: "Main batch",
    });

    await rpcUpdateClass(db, instId, clsId, {
      name: "Class 10",
      description: null,
      monthlyFeePaise: null,
    });
    expect(rpc).toHaveBeenLastCalledWith("update_class", {
      p_institute_id: instId,
      p_class_id: clsId,
      p_name: "Class 10",
      p_description: null,
      p_monthly_fee_paise: null,
    });

    await rpcSetClassStatus(db, instId, clsId, "active");
    expect(rpc).toHaveBeenLastCalledWith("set_class_status", {
      p_institute_id: instId,
      p_class_id: clsId,
      p_status: "active",
    });

    await rpcCreateBatch(db, instId, {
      sessionId: sesId,
      classId: clsId,
      name: "Morning",
      isDefault: true,
      days: ["Mon", "Wed"],
      startTime: "07:00",
      endTime: "08:00",
      capacity: 25,
      monthlyFeePaise: null,
    });
    expect(rpc).toHaveBeenLastCalledWith("create_batch", {
      p_institute_id: instId,
      p_session_id: sesId,
      p_class_id: clsId,
      p_name: "Morning",
      p_is_default: true,
      p_days: ["Mon", "Wed"],
      p_start_time: "07:00",
      p_end_time: "08:00",
      p_capacity: 25,
      p_monthly_fee_paise: null,
    });

    await rpcUpdateBatch(db, instId, batId, {
      name: "Morning A",
      isDefault: false,
      days: null,
      startTime: null,
      endTime: null,
      capacity: null,
      monthlyFeePaise: 120000,
    });
    expect(rpc).toHaveBeenLastCalledWith("update_batch", {
      p_institute_id: instId,
      p_batch_id: batId,
      p_name: "Morning A",
      p_is_default: false,
      p_days: null,
      p_start_time: null,
      p_end_time: null,
      p_capacity: null,
      p_monthly_fee_paise: 120000,
    });

    await rpcSetBatchStatus(db, instId, batId, "archived");
    expect(rpc).toHaveBeenLastCalledWith("set_batch_status", {
      p_institute_id: instId,
      p_batch_id: batId,
      p_status: "archived",
    });
  });

  it("parses bigint count values safely from numbers and strings", () => {
    expect(parsePgCount(1250)).toBe(1250);
    expect(parsePgCount("1250")).toBe(1250);
    expect(parsePgCount(-3)).toBe(0);
    expect(parsePgCount("invalid")).toBe(0);
  });

  it("loads occupancy above 1,000 students with student_counts and bounded keyset pagination", async () => {
    const bat2 = "44444444-4444-4444-4444-444444444444";
    const allStudents = Array.from({ length: 1250 }, (_, i) => ({
      id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
      batch_id: i < 700 ? batId : bat2,
    }));
    let studentQueries = 0;
    let studentCountsCalls = 0;

    const makeTableBuilder = (table: string) => {
      let gtId: string | null = null;
      const b = {
        select: () => b,
        eq: () => b,
        order: () => b,
        limit: () => b,
        gt: (_col: string, val: string) => {
          gtId = val;
          return b;
        },
        abortSignal: () => b,
        maybeSingle: () => {
          const val = Promise.resolve({
            data:
              table === "institute_subscriptions"
                ? {
                    institute_id: instId,
                    plan_code: "growth",
                    billing_interval: "monthly",
                    status: "active",
                    starts_at: "2026-01-01T00:00:00Z",
                    expires_at: "2027-01-01T00:00:00Z",
                  }
                : { student_limit: 1500 },
            error: null,
          });
          return Object.assign(val, { throwOnError: () => val });
        },
        throwOnError: () => {
          if (table === "students") {
            studentQueries++;
            const startIdx = gtId
              ? allStudents.findIndex((s) => s.id === gtId) + 1
              : 0;
            const page = allStudents.slice(
              startIdx,
              startIdx + OCCUPANCY_PAGE_SIZE,
            );
            return Promise.resolve({ data: page, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
      return b;
    };

    const db = {
      from: (table: string) => makeTableBuilder(table),
      rpc: (name: string) => {
        if (name === "student_counts") studentCountsCalls++;
        return {
          abortSignal: () =>
            Promise.resolve({
              data: [
                {
                  active_count: "1250",
                  inactive_count: "37",
                  student_limit: 1500,
                  batch_capacity: null,
                },
              ],
              error: null,
            }),
        };
      },
    } as unknown as SupabaseClient;

    const res = await fetchClassesWorkspace(
      db,
      instId,
      new AbortController().signal,
    );
    expect(studentCountsCalls).toBe(1);
    expect(studentQueries).toBe(2);
    expect(res.activeStudentTotal).toBe(1250);
    expect(res.inactiveStudentTotal).toBe(37);
    expect(res.studentLimit).toBe(1500);
    expect(res.batchCountsComplete).toBe(true);
    expect(res.countsSource).toBe("student_counts");
    expect(res.activeByBatch).toEqual({ [batId]: 700, [bat2]: 550 });
  });

  it("bounds scan pages for huge institutes and marks per-batch counts incomplete", async () => {
    let studentQueries = 0;
    const makeTableBuilder = (table: string) => {
      let pageIdx = 0;
      let gtId: string | null = null;
      const b = {
        select: () => b,
        eq: () => b,
        order: () => b,
        limit: () => b,
        gt: (_col: string, val: string) => {
          gtId = val;
          pageIdx = Number(val.split("-").pop()) / OCCUPANCY_PAGE_SIZE;
          return b;
        },
        abortSignal: () => b,
        maybeSingle: () => {
          const val = Promise.resolve({ data: null, error: null });
          return Object.assign(val, { throwOnError: () => val });
        },
        throwOnError: () => {
          if (table === "students") {
            studentQueries++;
            const base = gtId ? pageIdx * OCCUPANCY_PAGE_SIZE : 0;
            const page = Array.from(
              { length: OCCUPANCY_PAGE_SIZE },
              (_, i) => ({
                id: `00000000-0000-0000-0000-${String(base + i + 1).padStart(12, "0")}`,
                batch_id: batId,
              }),
            );
            return Promise.resolve({ data: page, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
      return b;
    };

    const db = {
      from: (table: string) => makeTableBuilder(table),
      rpc: () => ({
        abortSignal: () =>
          Promise.resolve({
            data: [
              {
                active_count: 15000,
                inactive_count: 0,
                student_limit: 20000,
                batch_capacity: null,
              },
            ],
            error: null,
          }),
      }),
    } as unknown as SupabaseClient;

    const res = await fetchClassesWorkspace(
      db,
      instId,
      new AbortController().signal,
    );
    expect(studentQueries).toBe(MAX_OCCUPANCY_PAGES);
    expect(res.activeStudentTotal).toBe(15000);
    expect(res.batchCountsComplete).toBe(false);
    expect(res.countsSource).toBe("student_counts");
  });

  it("handles zero active students, unavailable student_counts, and pre-00600 fallback", async () => {
    let studentQueries = 0;
    const baseFrom = (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        order: () => b,
        limit: () => b,
        gt: () => b,
        abortSignal: () => b,
        maybeSingle: () => {
          const val = Promise.resolve({
            data:
              table === "subscription_plans"
                ? { student_limit: 49 }
                : {
                    institute_id: instId,
                    plan_code: "free",
                    billing_interval: "free",
                    status: "active",
                    starts_at: "2026-01-01T00:00:00Z",
                    expires_at: null,
                  },
            error: null,
          });
          return Object.assign(val, { throwOnError: () => val });
        },
        throwOnError: () => {
          if (table === "students") studentQueries++;
          return Promise.resolve({ data: [], error: null });
        },
      };
      return b;
    };

    // 0 active students -> skips student scan completely
    const zeroDb = {
      from: baseFrom,
      rpc: () => ({
        abortSignal: () =>
          Promise.resolve({
            data: [
              {
                active_count: 0,
                inactive_count: 4,
                student_limit: 49,
                batch_capacity: null,
              },
            ],
            error: null,
          }),
      }),
    } as unknown as SupabaseClient;
    const zeroRes = await fetchClassesWorkspace(
      zeroDb,
      instId,
      new AbortController().signal,
    );
    expect(studentQueries).toBe(0);
    expect(zeroRes.batchCountsComplete).toBe(true);
    expect(zeroRes.inactiveStudentTotal).toBe(4);

    // 0 rows -> unavailable
    const emptyDb = {
      from: baseFrom,
      rpc: () => ({
        abortSignal: () => Promise.resolve({ data: [], error: null }),
      }),
    } as unknown as SupabaseClient;
    const emptyRes = await fetchClassesWorkspace(
      emptyDb,
      instId,
      new AbortController().signal,
    );
    expect(studentQueries).toBe(0);
    expect(emptyRes.countsSource).toBe("unavailable");
    expect(emptyRes.activeStudentTotal).toBeNull();
    expect(emptyRes.batchCountsComplete).toBe(false);

    // Missing student_counts (PGRST202) -> fallback to subscription_plans + bounded scan
    const fallbackDb = {
      from: baseFrom,
      rpc: () => ({
        abortSignal: () =>
          Promise.resolve({
            data: null,
            error: {
              code: "PGRST202",
              message: "Could not find the function public.student_counts",
            },
          }),
      }),
    } as unknown as SupabaseClient;
    const fallbackRes = await fetchClassesWorkspace(
      fallbackDb,
      instId,
      new AbortController().signal,
    );
    expect(fallbackRes.countsSource).toBe("fallback");
    expect(fallbackRes.studentLimit).toBe(49);
    expect(fallbackRes.activeStudentTotal).toBe(0);
    expect(fallbackRes.batchCountsComplete).toBe(true);

    // Targeted single-batch student_counts lookup
    const singleRpc = vi.fn().mockResolvedValue({
      data: [
        {
          active_count: "18",
          inactive_count: "2",
          student_limit: 49,
          batch_capacity: 20,
        },
      ],
      error: null,
    });
    const batchRow = await fetchBatchStudentCount(
      { rpc: singleRpc } as unknown as SupabaseClient,
      instId,
      batId,
    );
    expect(singleRpc).toHaveBeenCalledWith("student_counts", {
      p_institute_id: instId,
      p_batch_id: batId,
    });
    expect(batchRow).toEqual({
      active_count: 18,
      inactive_count: 2,
      student_limit: 49,
      batch_capacity: 20,
    });
  });
});
