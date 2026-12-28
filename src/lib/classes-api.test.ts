import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  countActiveStudentsByBatch,
  deriveSessionState,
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
});
