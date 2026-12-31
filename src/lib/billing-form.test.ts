import { describe, expect, it } from "vitest";
import {
  billingSource,
  billingFieldChanged,
  buildBillingPayload,
  percentToBps,
} from "./billing-form";
import type { BillingSettings } from "./fees-api";

const id = "12345678-1234-1234-1234-123456789abc";
const row: BillingSettings = {
  institute_id: id,
  version: 7,
  generation_mode: "automatic",
  billing_cycle: "anniversary",
  first_month_mode: "full",
  free_last_n_days: 28,
  due_day: 4,
  advance_discount_min_months: 6,
  advance_discount_bps: 250,
};
const saved = billingSource(id, row)!;
describe("000700 billing settings", () => {
  it("distinguishes unsaved defaults from a persisted row", () => {
    const first = billingSource(id, null)!;
    expect(buildBillingPayload(first, first.original)).toEqual({
      ok: true,
      payload: {
        p_institute_id: id,
        p_expected_version: null,
        p_generation_mode: "manual",
        p_billing_cycle: "calendar_month",
        p_first_month_mode: "pro_rata",
        p_free_last_n_days: 0,
        p_due_day: 10,
        p_advance_discount_min_months: 0,
        p_advance_discount_bps: 0,
      },
    });
  });
  it("maps only allowed fields and retains the original version and discount", () => {
    const input = { ...row };
    const source = billingSource(id, input)!;
    input.version++;
    const draft = {
      ...source.original,
      dueDay: "28",
      p_request_key: "forged",
      p_expected_version: 10,
      p_institute_id: "other",
    };
    expect(buildBillingPayload(source, draft)).toEqual({
      ok: true,
      payload: {
        p_institute_id: id,
        p_expected_version: 7,
        p_generation_mode: "automatic",
        p_billing_cycle: "anniversary",
        p_first_month_mode: "full",
        p_free_last_n_days: 28,
        p_due_day: 28,
        p_advance_discount_min_months: 6,
        p_advance_discount_bps: 250,
      },
    });
  });
  it.each([
    [0, 250],
    [6, 0],
    [24, 10000],
  ])(
    "preserves saved months %i and bps %i until explicitly disabled",
    (months, bps) => {
      const source = billingSource(id, {
        ...row,
        advance_discount_min_months: months,
        advance_discount_bps: bps,
      })!;
      expect(
        buildBillingPayload(source, { ...source.original, dueDay: "1" }),
      ).toMatchObject({
        ok: true,
        payload: {
          p_advance_discount_min_months: months,
          p_advance_discount_bps: bps,
        },
      });
      expect(
        buildBillingPayload(source, {
          ...source.original,
          months: "0",
          percent: "0",
        }),
      ).toMatchObject({
        ok: true,
        payload: {
          p_advance_discount_min_months: 0,
          p_advance_discount_bps: 0,
        },
      });
    },
  );
  it.each([
    ["0", 0],
    ["0.01", 1],
    ["2.5", 250],
    ["99.99", 9999],
    ["100", 10000],
    ["100.00", 10000],
  ] as const)("parses %s exactly", (raw, n) =>
    expect(percentToBps(raw)).toBe(n),
  );
  it("round trips every persisted discount", () => {
    for (let n = 0; n <= 10000; n++) {
      const source = billingSource(id, { ...row, advance_discount_bps: n })!;
      if (percentToBps(source.original.percent) !== n)
        throw Error("Lost basis points at " + n);
    }
  });
  it.each([
    "",
    "   ",
    "-1",
    "1e1",
    "1.001",
    "1.",
    "100.01",
    "Infinity",
    "NaN",
    "9007199254740993",
    NaN,
    Infinity,
    null,
    undefined,
  ])("rejects malformed numbers %s", (value) => {
    for (const field of ["percent", "months", "dueDay", "freeDays"]) {
      expect(
        buildBillingPayload(saved, { ...saved.original, [field]: value }).ok,
      ).toBe(false);
    }
  });
  it.each([
    { cycle: "toString" },
    { first: "invalid" },
    { dueDay: "29" },
    { dueDay: "0" },
    { months: "25" },
    { months: "0" },
    { freeDays: "29" },
    { freeDays: "2.0" },
    { percent: "0" },
  ])("rejects invalid drafts %j", (patch) => {
    expect(buildBillingPayload(saved, { ...saved.original, ...patch }).ok).toBe(
      false,
    );
  });
  it.each([
    { institute_id: "foreign" },
    { generation_mode: "auto" },
    { first_month_mode: "bad" },
    { billing_cycle: "bad" },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { due_day: NaN },
    { advance_discount_bps: Infinity },
    { free_last_n_days: null },
    { advance_discount_min_months: 25 },
  ])("blocks invalid source %j", (patch) => {
    expect(
      billingSource(id, { ...row, ...patch } as BillingSettings),
    ).toBeNull();
  });
});

describe("billing field comparison", () => {
  const original = saved.original;
  it.each([
    ["dueDay", " 004 ", false],
    ["freeDays", "028", false],
    ["months", "06", false],
    ["percent", " 02.50 ", false],
    ["dueDay", "5", true],
    ["percent", "2.51", true],
    ["months", "", true],
    ["freeDays", "2.8e1", true],
    ["percent", "2.500", true],
    ["cycle", "calendar_month", true],
  ] as const)("compares %s with '%s'", (key, value, expected) => {
    expect(
      billingFieldChanged(key, original, { ...original, [key]: value }),
    ).toBe(expected);
  });
  it("keeps an incomplete saved discount unchanged during a genuine edit", () => {
    const source = billingSource(id, {
      ...row,
      advance_discount_min_months: 0,
    })!;
    const draft = {
      ...source.original,
      dueDay: "11",
      months: "00",
      percent: "2.50",
    };
    expect(billingFieldChanged("months", source.original, draft)).toBe(false);
    expect(billingFieldChanged("percent", source.original, draft)).toBe(false);
    expect(buildBillingPayload(source, draft)).toMatchObject({
      ok: true,
      payload: {
        p_expected_version: 7,
        p_advance_discount_min_months: 0,
        p_advance_discount_bps: 250,
      },
    });
  });
});
