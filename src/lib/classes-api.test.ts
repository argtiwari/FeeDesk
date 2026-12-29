import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_CONSISTENCY_ATTEMPTS,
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
const bat2Id = "44444444-4444-4444-4444-444444444444";

function mockRpcClient(returnData: unknown = {}) {
  const rpc = vi.fn().mockResolvedValue({ data: returnData, error: null });
  return { rpc, db: { rpc } as unknown as SupabaseClient };
}

function makeChainResult<T>(value: T) {
  const p = Promise.resolve(value);
  return Object.assign(p, { throwOnError: () => p });
}

function makeRosterRows(count: number, splitAt = count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
    batch_id: i < splitAt ? batId : bat2Id,
  }));
}

function makeWorkspaceDb(opts: {
  getStudentPage: (
    gtId: string | null,
    callIndex: number,
  ) => {
    id: string;
    batch_id: string;
  }[];
  getCounts: (callIndex: number) => {
    data: unknown;
    error: unknown;
  };
  planLimit?: number;
}) {
  let studentCalls = 0;
  let countCalls = 0;

  const db = {
    from: (table: string) => {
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
        maybeSingle: () =>
          makeChainResult({
            data:
              table === "subscription_plans"
                ? { student_limit: opts.planLimit ?? 49 }
                : {
                    institute_id: instId,
                    plan_code: "growth",
                    billing_interval: "monthly",
                    status: "active",
                    starts_at: "2026-01-01T00:00:00Z",
                    expires_at: "2027-01-01T00:00:00Z",
                  },
            error: null,
          }),
        throwOnError: () => {
          if (table === "students") {
            const idx = studentCalls++;
            return Promise.resolve({
              data: opts.getStudentPage(gtId, idx),
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        },
      };
      return b;
    },
    rpc: () => ({
      abortSignal: () => {
        const idx = countCalls++;
        return Promise.resolve(opts.getCounts(idx));
      },
    }),
  } as unknown as SupabaseClient;

  return {
    db,
    getStudentCalls: () => studentCalls,
    getCountCalls: () => countCalls,
  };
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
        {
          kind: "ongoing",
          status: "archived",
          starts_on: null,
          ends_on: null,
        },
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

  it("loads occupancy above 1,000 students with pre/post student_counts bracket and keyset pagination", async () => {
    const roster = makeRosterRows(1250, 700);
    const mock = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId ? roster.findIndex((r) => r.id === gtId) + 1 : 0;
        return roster.slice(start, start + OCCUPANCY_PAGE_SIZE);
      },
      getCounts: () => ({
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
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getCountCalls()).toBe(2); // pre + post bracket
    expect(mock.getStudentCalls()).toBe(2);
    expect(res.activeStudentTotal).toBe(1250);
    expect(res.inactiveStudentTotal).toBe(37);
    expect(res.studentLimit).toBe(1500);
    expect(res.batchCountsComplete).toBe(true);
    expect(res.countsSource).toBe("student_counts");
    expect(res.activeByBatch).toEqual({ [batId]: 700, [bat2Id]: 550 });
  });

  it("retries once on concurrent admission and reconciles to exact new total", async () => {
    const rosterAfter = makeRosterRows(1001, 600);
    let currentRoster = rosterAfter.slice(0, 1000);
    const mock = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId
          ? currentRoster.findIndex((r) => r.id === gtId) + 1
          : 0;
        return currentRoster.slice(start, start + OCCUPANCY_PAGE_SIZE);
      },
      getCounts: (idx) => {
        if (idx === 0) {
          // Student admitted immediately after pre-count.
          currentRoster = rosterAfter;
          return {
            data: [
              {
                active_count: 1000,
                inactive_count: 0,
                student_limit: 1500,
                batch_capacity: null,
              },
            ],
            error: null,
          };
        }
        return {
          data: [
            {
              active_count: 1001,
              inactive_count: 0,
              student_limit: 1500,
              batch_capacity: null,
            },
          ],
          error: null,
        };
      },
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getCountCalls()).toBe(3); // pre(1000) -> post(1001) -> retry post(1001)
    expect(res.activeStudentTotal).toBe(1001);
    expect(res.batchCountsComplete).toBe(true);
    expect(res.activeByBatch).toEqual({ [batId]: 600, [bat2Id]: 401 });
  });

  it("retries once on concurrent deactivation when scan hits empty page below initial total", async () => {
    const rosterAfter = makeRosterRows(999, 500);
    const mock = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId
          ? rosterAfter.findIndex((r) => r.id === gtId) + 1
          : 0;
        return rosterAfter.slice(start, start + OCCUPANCY_PAGE_SIZE);
      },
      getCounts: (idx) => ({
        data: [
          {
            active_count: idx === 0 ? 1000 : 999,
            inactive_count: idx === 0 ? 0 : 1,
            student_limit: 1500,
            batch_capacity: null,
          },
        ],
        error: null,
      }),
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getCountCalls()).toBe(3);
    expect(res.activeStudentTotal).toBe(999);
    expect(res.inactiveStudentTotal).toBe(1);
    expect(res.batchCountsComplete).toBe(true);
    expect(res.activeByBatch).toEqual({ [batId]: 500, [bat2Id]: 499 });
  });

  it("never marks unexpected empty pages complete when authoritative total remains higher", async () => {
    const mock = makeWorkspaceDb({
      getStudentPage: () => [],
      getCounts: () => ({
        data: [
          {
            active_count: 500,
            inactive_count: 0,
            student_limit: 1500,
            batch_capacity: null,
          },
        ],
        error: null,
      }),
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getStudentCalls()).toBe(MAX_CONSISTENCY_ATTEMPTS);
    expect(res.activeStudentTotal).toBe(500);
    expect(res.batchCountsComplete).toBe(false);
    expect(res.activeByBatch).toEqual({});
  });

  it("handles reduced server page limits accurately (e.g. 300 rows/page)", async () => {
    const roster = makeRosterRows(750, 400);
    const serverCap = 300;
    const mock = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId ? roster.findIndex((r) => r.id === gtId) + 1 : 0;
        return roster.slice(start, start + serverCap);
      },
      getCounts: () => ({
        data: [
          {
            active_count: 750,
            inactive_count: 2,
            student_limit: 1000,
            batch_capacity: null,
          },
        ],
        error: null,
      }),
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getStudentCalls()).toBe(3); // 300 + 300 + 150
    expect(res.activeStudentTotal).toBe(750);
    expect(res.batchCountsComplete).toBe(true);
    expect(res.activeByBatch).toEqual({ [batId]: 400, [bat2Id]: 350 });
  });

  it("respects scan ceiling both for >10k totals and reduced server page limits", async () => {
    // Case A: authoritative total > MAX_OCCUPANCY_PAGES * OCCUPANCY_PAGE_SIZE skips scan.
    const huge = makeWorkspaceDb({
      getStudentPage: () => makeRosterRows(OCCUPANCY_PAGE_SIZE),
      getCounts: () => ({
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
    });
    const hugeRes = await fetchClassesWorkspace(
      huge.db,
      instId,
      new AbortController().signal,
    );
    expect(huge.getStudentCalls()).toBe(0);
    expect(hugeRes.activeStudentTotal).toBe(15000);
    expect(hugeRes.batchCountsComplete).toBe(false);
    expect(hugeRes.activeByBatch).toEqual({});

    // Case B: reduced server page size (500) hits MAX_OCCUPANCY_PAGES with 6000 active.
    const serverCap = 500;
    const roster = makeRosterRows(6000);
    const capped = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId ? roster.findIndex((r) => r.id === gtId) + 1 : 0;
        return roster.slice(start, start + serverCap);
      },
      getCounts: () => ({
        data: [
          {
            active_count: 6000,
            inactive_count: 0,
            student_limit: 10000,
            batch_capacity: null,
          },
        ],
        error: null,
      }),
    });
    const cappedRes = await fetchClassesWorkspace(
      capped.db,
      instId,
      new AbortController().signal,
    );
    expect(capped.getStudentCalls()).toBe(MAX_OCCUPANCY_PAGES);
    expect(capped.getCountCalls()).toBe(1); // does not waste retry on scan ceiling
    expect(cappedRes.activeStudentTotal).toBe(6000);
    expect(cappedRes.batchCountsComplete).toBe(false);
    expect(cappedRes.activeByBatch).toEqual({});
  });

  it("returns incomplete when authoritative totals keep shifting across bounded retries", async () => {
    const countsSequence = [500, 501, 502];
    const mock = makeWorkspaceDb({
      getStudentPage: (_gtId, idx) =>
        idx === 0 ? makeRosterRows(500) : makeRosterRows(501),
      getCounts: (idx) => ({
        data: [
          {
            active_count: countsSequence[idx] ?? 502,
            inactive_count: 0,
            student_limit: 1000,
            batch_capacity: null,
          },
        ],
        error: null,
      }),
    });

    const res = await fetchClassesWorkspace(
      mock.db,
      instId,
      new AbortController().signal,
    );
    expect(mock.getCountCalls()).toBe(3); // pre(500) -> post(501) -> retry post(502)
    expect(res.activeStudentTotal).toBe(502);
    expect(res.batchCountsComplete).toBe(false);
    expect(res.activeByBatch).toEqual({});
  });

  it("handles zero active students, unavailable student_counts, and truncated fallback safely", async () => {
    // 0 active students -> skips student scan completely
    const zero = makeWorkspaceDb({
      getStudentPage: () => [],
      getCounts: () => ({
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
    });
    const zeroRes = await fetchClassesWorkspace(
      zero.db,
      instId,
      new AbortController().signal,
    );
    expect(zero.getStudentCalls()).toBe(0);
    expect(zeroRes.batchCountsComplete).toBe(true);
    expect(zeroRes.inactiveStudentTotal).toBe(4);

    // 0 rows -> unavailable
    const empty = makeWorkspaceDb({
      getStudentPage: () => [],
      getCounts: () => ({ data: [], error: null }),
    });
    const emptyRes = await fetchClassesWorkspace(
      empty.db,
      instId,
      new AbortController().signal,
    );
    expect(empty.getStudentCalls()).toBe(0);
    expect(emptyRes.countsSource).toBe("unavailable");
    expect(emptyRes.activeStudentTotal).toBeNull();
    expect(emptyRes.batchCountsComplete).toBe(false);

    // Missing student_counts (PGRST202) reaching natural EOF
    const fallbackClean = makeWorkspaceDb({
      getStudentPage: () => [],
      getCounts: () => ({
        data: null,
        error: {
          code: "PGRST202",
          message: "Could not find the function public.student_counts",
        },
      }),
      planLimit: 49,
    });
    const fallbackRes = await fetchClassesWorkspace(
      fallbackClean.db,
      instId,
      new AbortController().signal,
    );
    expect(fallbackRes.countsSource).toBe("fallback");
    expect(fallbackRes.studentLimit).toBe(49);
    expect(fallbackRes.activeStudentTotal).toBe(0);
    expect(fallbackRes.batchCountsComplete).toBe(true);

    // Missing student_counts hitting scan ceiling -> NEVER present truncated total as exact
    const hugeRoster = makeRosterRows(
      MAX_OCCUPANCY_PAGES * OCCUPANCY_PAGE_SIZE + 50,
    );
    const fallbackTrunc = makeWorkspaceDb({
      getStudentPage: (gtId) => {
        const start = gtId ? hugeRoster.findIndex((r) => r.id === gtId) + 1 : 0;
        return hugeRoster.slice(start, start + OCCUPANCY_PAGE_SIZE);
      },
      getCounts: () => ({
        data: null,
        error: {
          code: "PGRST202",
          message: "Could not find the function public.student_counts",
        },
      }),
      planLimit: 49,
    });
    const truncRes = await fetchClassesWorkspace(
      fallbackTrunc.db,
      instId,
      new AbortController().signal,
    );
    expect(truncRes.countsSource).toBe("fallback");
    expect(truncRes.activeStudentTotal).toBeNull();
    expect(truncRes.batchCountsComplete).toBe(false);
    expect(truncRes.activeByBatch).toEqual({});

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
