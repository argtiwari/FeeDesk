import { it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  profileIntent,
  transition,
  studentApi,
  problem,
  eligible,
  history,
  type Person,
} from "./student-api";
import { studentToDraft } from "./student-types";
const student: Person = {
  name: "Anu",
  student_id: "Imported-01",
  guardian_name: "Asha",
  mobile: "9876543210",
  id: "id",
  institute_id: "office",
  admitted_on: "2026-02-01",
  address: "Address",
  batch_id: "batch",
  previous_school: "Primary",
  whatsapp_same: false,
  whatsapp_mobile: "9777777777",
  active: true,
  created_at: "",
  updated_at: "",
  version: 13,
};
const draft = studentToDraft(student);
it("edits only changed optional fields and explicitly clears intentional blanks", () => {
  const { args } = profileIntent(
    { ...draft, address: " ", father_name: "Raj" },
    student,
  );
  expect(args).toEqual({
    p_student_id: "id",
    p_expected_version: 13,
    p_name: "Anu",
    p_guardian_name: "Asha",
    p_mobile: student.mobile,
    p_admitted_on: student.admitted_on,
    p_father_name: "Raj",
    p_clear_fields: ["address"],
  });
  const same = profileIntent({ ...draft, whatsapp_same: true }, student).args;
  expect(same.p_whatsapp_same).toBe(true);
  expect(same).not.toHaveProperty("p_whatsapp_mobile");
});
it("retains version, payload and key across ambiguous network retries", async () => {
  const rpc = vi
    .fn()
    .mockReturnValueOnce({
      abortSignal: async () => ({ error: { code: "08006" } }),
    })
    .mockReturnValue({
      abortSignal: async () => ({
        data: { student, event_id: 999, replayed: true },
      }),
    });
  const api = studentApi({ rpc } as unknown as SupabaseClient, "office");
  const intent = transition("transfer_student_batch", student, "2026-03-01", {
    p_target_batch_id: "new",
  });
  const send = api.prepare(intent);
  await expect(send()).rejects.toEqual({ code: "08006" });
  expect((await send()).replayed).toBe(true);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[0][1]).toMatchObject({
    p_expected_version: 13,
    p_institute_id: "office",
    p_student_id: "id",
    p_target_batch_id: "new",
    p_request_key: expect.any(String),
  });
  await api.prepare(intent)();
  expect(rpc.mock.calls[2][1].p_request_key).not.toBe(
    rpc.mock.calls[0][1].p_request_key,
  );
});
it("does not accept a different tenant or absent counts", async () => {
  const rpc = vi
    .fn()
    .mockReturnValueOnce({ abortSignal: async () => ({ data: { student } }) })
    .mockReturnValue({ abortSignal: async () => ({ data: [] }) });
  const api = studentApi({ rpc } as unknown as SupabaseClient, "other");
  const signal = new AbortController().signal;
  await expect(api.profile("id", signal)).rejects.toMatchObject({
    code: "P0002",
  });
  await expect(api.counts(signal)).rejects.toMatchObject({ code: "42501" });
});
it("restricts admission to current sessions and keeps unknown baseline dates", () => {
  const session = {
    name: "Test",
    id: "1",
    status: "active",
    kind: "dated",
    starts_on: "2026-02-02",
    ends_on: "2026-03-01",
  } as const;
  expect(eligible(session, "2026-03-01")).toBe(true);
  expect(eligible(session, "2026-03-02")).toBe(false);
  expect(eligible({ ...session, status: "archived" }, "2026-02-02")).toBe(
    false,
  );
  expect(
    history(
      [
        {
          id: 1,
          event_type: "baseline",
          actor_id: null,
          effective_date: null,
          reason_code: null,
          reason_note: null,
          from_batch_id: null,
          to_batch_id: null,
        },
      ],
      new Map(),
    )[0],
  ).toMatchObject({ date: "", action: "Baseline" });
});
it.each([
  ["40001", "stale"],
  ["42501", "denied"],
  ["P0001", "duplicate"],
  ["23514", "invalid"],
  ["40P01", "retry"],
  ["55P03", "retry"],
])("maps %s without exposing diagnostics", (code, kind) => {
  const result = problem({ code, message: "private detail" });
  expect(result.kind).toBe(kind);
  expect(result.message).not.toContain("private detail");
});
