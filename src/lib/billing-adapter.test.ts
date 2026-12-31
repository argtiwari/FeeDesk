import { describe, expect, it, vi } from "vitest";
import {
  billingOperation,
  createBillingAdapter,
  type BillingSession,
} from "./billing-adapter";
import {
  billingSource,
  buildBillingPayload,
  type BillingPayload,
} from "./billing-form";
import type { BillingSettings } from "./fees-api";

const instituteId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const session: BillingSession = {
  actorId,
  instituteId,
  epoch: 1,
  operation: billingOperation,
  role: "admin",
  activeTerm: true,
};
const saved: BillingSettings = {
  institute_id: instituteId,
  version: 3,
  generation_mode: "automatic",
  billing_cycle: "calendar_month",
  first_month_mode: "full",
  due_day: 10,
  free_last_n_days: 4,
  advance_discount_bps: 250,
  advance_discount_min_months: 0,
};
const stamp = "2026-12-31T00:00:00+00:00";
function success(settings: BillingSettings, replayed = false) {
  return {
    status: 200,
    error: null,
    data: {
      replayed,
      settings: {
        ...settings,
        updated_by: actorId,
        created_at: stamp,
        updated_at: stamp,
      },
    },
  };
}
function failure(status: number, code: string) {
  return {
    status,
    data: null,
    error: { code, message: "Database rejected this operation" },
  };
}
function setup(initial: BillingSettings | null = saved) {
  const source = billingSource(instituteId, initial)!;
  const mapped = buildBillingPayload(source, {
    ...source.original,
    dueDay: " 012 ",
    percent: initial ? "2.50" : "0.0",
  });
  if (!mapped.ok) throw Error("Invalid test inputs");
  const row: BillingSettings = initial
    ? { ...initial, version: 4, due_day: 12 }
    : {
        institute_id: instituteId,
        version: 1,
        generation_mode: "manual",
        billing_cycle: "calendar_month",
        first_month_mode: "pro_rata",
        free_last_n_days: 0,
        due_day: 12,
        advance_discount_min_months: 0,
        advance_discount_bps: 0,
      };
  const current = vi.fn<() => BillingSession | null>(() => session);
  const executeMock = vi
    .fn<(s: BillingSession, p: Readonly<BillingPayload>) => Promise<unknown>>()
    .mockResolvedValue(success(row));
  const refresh = vi
    .fn<() => Promise<BillingSettings | null>>()
    .mockResolvedValue(row);
  const submit = createBillingAdapter(source, session, {
    current,
    executeMock,
    refresh,
  });
  return {
    payload: mapped.payload,
    submit,
    current,
    executeMock,
    refresh,
    row,
  };
}

describe("isolated upsert_billing_settings", () => {
  it.each([null, saved])(
    "confirms creation or exact original version %#",
    async (initial) => {
      const { submit, payload, executeMock, refresh, row } = setup(initial);
      const promise = submit(payload);
      payload.p_due_day = 23;
      const [scope, snapshot] = executeMock.mock.calls[0];
      expect(scope).toEqual(session);
      expect(Object.isFrozen(scope) && Object.isFrozen(snapshot)).toBe(true);
      expect(snapshot).not.toHaveProperty("p_request_key");
      expect(snapshot).toEqual({
        ...payload,
        p_due_day: 12,
        p_expected_version: initial?.version ?? null,
        p_advance_discount_min_months: 0,
        p_advance_discount_bps: initial ? 250 : 0,
        p_generation_mode: initial ? "automatic" : "manual",
      });
      expect(await promise).toEqual({
        kind: "confirmed",
        version: row.version,
        replayed: false,
        refresh: "current",
      });
      expect(refresh).toHaveBeenCalledOnce();
      expect(await submit(payload)).toEqual({ kind: "blocked" });
    },
  );
  it.each([
    { p_request_key: "forged" },
    { request_key: "forged" },
    { p_request_key: undefined },
    { p_due_day: { nested: [1] } },
    { p_due_day: "12" },
    { p_expected_version: 4 },
    { p_institute_id: actorId },
    { p_generation_mode: "manual" },
    { p_advance_discount_bps: 320 },
    { operation: "other" },
  ])("blocks injected or conflicting input %#", async (patch) => {
    const { submit, payload, executeMock } = setup();
    expect(await submit({ ...payload, ...patch } as BillingPayload)).toEqual({
      kind: "blocked",
    });
    expect(executeMock).not.toHaveBeenCalled();
  });
  it("rejects accessors before invoking them", async () => {
    const { submit, payload, executeMock } = setup();
    const getter = vi.fn(() => 12);
    Object.defineProperty(payload, "p_due_day", { get: getter });
    await submit(payload);
    expect(getter).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { actorId: instituteId },
    { instituteId: actorId },
    { epoch: 2 },
    { operation: "other" },
    { role: "accountant" },
    { activeTerm: false },
  ])(
    "rechecks identity, operation and access just before execution %#",
    async (patch) => {
      const { submit, payload, current, executeMock } = setup();
      current.mockReturnValue(
        patch ? ({ ...session, ...patch } as BillingSession) : null,
      );
      expect(await submit(payload)).toEqual({ kind: "blocked" });
      expect(executeMock).not.toHaveBeenCalled();
    },
  );
  it.each([
    [403, "42501", "access"],
    [409, "40001", "stale"],
    [400, "23514", "validation"],
    [400, "23502", "validation"],
  ] as const)("handles %i %s", async (status, code, reason) => {
    const { submit, payload, executeMock, refresh, row } = setup();
    executeMock
      .mockResolvedValueOnce(failure(status, code))
      .mockResolvedValueOnce(success({ ...row, due_day: 13 }));
    expect(await submit(payload)).toEqual({ kind: "rejected", reason });
    expect(refresh).not.toHaveBeenCalled();
    expect(payload.p_expected_version).toBe(3);
    expect((await submit({ ...payload, p_due_day: 13 })).kind).toBe(
      reason === "validation" ? "confirmed" : "blocked",
    );
  });
  it.each([
    null,
    undefined,
    {},
    failure(408, "23514"),
    failure(429, "40001"),
    failure(500, "42501"),
    failure(502, "22023"),
    failure(503, "23514"),
    failure(403, "40001"),
    failure(400, "42501"),
    failure(200, "23514"),
    failure(400, "22023"),
    { status: 200, error: null, data: {} },
    { ...success(saved), status: 403 },
    { ...success(saved), error: failure(400, "23514").error },
  ])("keeps ambiguous evidence unresolved %#", async (value) => {
    const { submit, payload, executeMock, refresh, current } = setup();
    executeMock.mockResolvedValueOnce(value);
    expect(await submit(payload)).toEqual({ kind: "uncertain" });
    expect(refresh).not.toHaveBeenCalled();
    current.mockReturnValue(null);
    expect((await submit(payload)).kind).toBe("blocked");
    current.mockReturnValue(session);
    expect((await submit(payload)).kind).toBe("blocked");
    expect(executeMock).toHaveBeenCalledOnce();
  });
  it.each([
    { version: 3 },
    { version: 5 },
    { institute_id: actorId },
    { updated_by: instituteId },
    { generation_mode: "manual" },
    { billing_cycle: "anniversary" },
    { first_month_mode: "pro_rata" },
    { free_last_n_days: 3 },
    { due_day: 11 },
    { advance_discount_bps: 0 },
    { advance_discount_min_months: 1 },
    { updated_at: "yesterday" },
    { created_at: "2027-01-01T00:00:00Z" },
  ])("rejects contradictory replay fields %#", async (patch) => {
    const { submit, payload, executeMock, row } = setup();
    const response = success(row, true);
    Object.assign(response.data.settings, patch);
    executeMock.mockResolvedValue(response);
    expect(await submit(payload)).toEqual({ kind: "uncertain" });
  });
  it.each([undefined, "false", 0, null])(
    "requires a boolean replay marker %#",
    async (replayed) => {
      const { submit, payload, executeMock, row } = setup();
      const response = success(row);
      executeMock.mockResolvedValue({
        ...response,
        data: { ...response.data, replayed },
      });
      expect(await submit(payload)).toEqual({ kind: "uncertain" });
    },
  );
  it("keeps historical replay separate from newer settings", async () => {
    const { submit, payload, executeMock, row, refresh } = setup();
    executeMock.mockResolvedValue(success(row, true));
    refresh.mockResolvedValue({ ...row, version: 6, due_day: 19 });
    expect(await submit(payload)).toEqual({
      kind: "confirmed",
      replayed: true,
      version: 4,
      refresh: "newer",
    });
    expect(payload.p_expected_version).toBe(3);
  });
  it.each(["failure", "missing", "foreign", "stale", "contradiction"])(
    "does not undo confirmation on %s refresh",
    async (mode) => {
      const { submit, payload, refresh, row } = setup();
      if (mode === "failure") refresh.mockRejectedValue(new Error("offline"));
      if (mode === "missing") refresh.mockResolvedValue(null);
      if (mode === "foreign")
        refresh.mockResolvedValue({ ...row, institute_id: actorId });
      if (mode === "stale") refresh.mockResolvedValue(saved);
      if (mode === "contradiction")
        refresh.mockResolvedValue({ ...row, due_day: 1 });
      expect(await submit(payload)).toMatchObject({
        kind: "confirmed",
        refresh: "unavailable",
      });
    },
  );
  it.each(["timeout", "connection lost"])(
    "does not infer commit after %s",
    async (message) => {
      const { submit, payload, executeMock, refresh, row } = setup();
      let stored = saved;
      executeMock.mockImplementation(async () => {
        stored = row;
        throw Error(message);
      });
      expect(await submit(payload)).toEqual({ kind: "uncertain" });
      expect(stored.version).toBe(4);
      expect(refresh).not.toHaveBeenCalled();
      await refresh();
      expect(await submit(payload)).toEqual({ kind: "blocked" });
      expect(executeMock).toHaveBeenCalledOnce();
    },
  );
  it("blocks double submission and discards delayed results after logout", async () => {
    const { submit, payload, current, executeMock, refresh } = setup();
    const first = submit(payload);
    const second = submit(payload);
    current.mockReturnValue(null);
    expect(await Promise.all([first, second])).toEqual([
      { kind: "blocked" },
      { kind: "blocked" },
    ]);
    expect(executeMock).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });
  it("does not publish a delayed refresh into a new session", async () => {
    const { submit, payload, current, refresh, row } = setup();
    refresh.mockImplementation(async () => {
      current.mockReturnValue({ ...session, epoch: 2 });
      return row;
    });
    expect(await submit(payload)).toEqual({ kind: "blocked" });
  });
});

describe("contradictory and delayed billing evidence", () => {
  it.each(["envelope", "row", "getter"])(
    "does not confirm an inconsistent %s",
    async (mode) => {
      const { submit, payload, row, executeMock, refresh } = setup();
      const response = success(row);
      if (mode === "envelope") Object.assign(response, { code: "42501" });
      if (mode === "row")
        Object.assign(response.data.settings, { error: "failed" });
      if (mode === "getter")
        Object.defineProperty(response.data, "replayed", { get: () => false });
      executeMock.mockResolvedValue(response);
      expect(await submit(payload)).toEqual({ kind: "uncertain" });
      expect(refresh).not.toHaveBeenCalled();
    },
  );
  it("a session read failure after confirmation cannot turn the commit into uncertainty", async () => {
    const { submit, payload, current } = setup();
    current.mockReturnValueOnce(session).mockImplementation(() => {
      throw Error("session unavailable");
    });
    expect(await submit(payload)).toEqual({ kind: "blocked" });
  });
});
