import { describe, expect, it } from "vitest";
import {
  MAX_SAFE_PAISE,
  formatBpsToPercent,
  formatIstDate,
  formatIstTimestamp,
  formatPaiseToINR,
  parsePaiseValue,
  parsePgBigInt,
  parseRupeesToPaise,
} from "./money";

describe("money utilities (integer paise only, zero floating-point math)", () => {
  it("parses valid PostgreSQL integer/bigint values and digit strings", () => {
    expect(parsePaiseValue(0)).toBe(0);
    expect(parsePaiseValue(150000)).toBe(150000);
    expect(parsePaiseValue("0")).toBe(0);
    expect(parsePaiseValue(" 125050 ")).toBe(125050);
    expect(parsePaiseValue(MAX_SAFE_PAISE)).toBe(MAX_SAFE_PAISE);
    expect(parsePaiseValue(String(MAX_SAFE_PAISE))).toBe(MAX_SAFE_PAISE);
  });

  it("rejects floats, negatives, unsafe bigints, scientific notation and invalid types", () => {
    expect(parsePaiseValue(-1)).toBeNull();
    expect(parsePaiseValue("-100")).toBeNull();
    expect(parsePaiseValue(10.5)).toBeNull();
    expect(parsePaiseValue("10.50")).toBeNull();
    expect(parsePaiseValue("1e5")).toBeNull();
    expect(parsePaiseValue("0123")).toBeNull();
    expect(parsePaiseValue(NaN)).toBeNull();
    expect(parsePaiseValue(Infinity)).toBeNull();
    expect(parsePaiseValue(MAX_SAFE_PAISE + 1)).toBeNull();
    expect(parsePaiseValue("9007199254740992")).toBeNull(); // 2^53 (unsafe)
    expect(parsePaiseValue(true)).toBeNull();
    expect(parsePaiseValue(null)).toBeNull();
    expect(parsePaiseValue(undefined)).toBeNull();
    expect(parsePaiseValue({})).toBeNull();
  });

  it("enforces min/max bounds on parsePgBigInt", () => {
    expect(parsePgBigInt("10", { min: 1, max: 28 })).toBe(10);
    expect(parsePgBigInt(0, { min: 1 })).toBeNull();
    expect(parsePgBigInt(29, { min: 1, max: 28 })).toBeNull();
    expect(parsePgBigInt("99999999999999999999", { min: 0 })).toBeNull();
  });

  it("parses INR rupee strings strictly without parseFloat rounding drift", () => {
    expect(parseRupeesToPaise("0")).toEqual({ ok: true, paise: 0 });
    expect(parseRupeesToPaise("499")).toEqual({ ok: true, paise: 49900 });
    expect(parseRupeesToPaise("₹1,250.5")).toEqual({ ok: true, paise: 125050 });
    expect(parseRupeesToPaise("1,00,000.05")).toEqual({
      ok: true,
      paise: 10000005,
    });
    expect(parseRupeesToPaise("19.99")).toEqual({ ok: true, paise: 1999 });
    expect(parseRupeesToPaise("")).toMatchObject({ ok: false });
    expect(parseRupeesToPaise("-10")).toMatchObject({ ok: false });
    expect(parseRupeesToPaise("10.123")).toMatchObject({ ok: false });
    expect(parseRupeesToPaise("1e3")).toMatchObject({ ok: false });
    expect(parseRupeesToPaise("99999999999999999")).toMatchObject({
      ok: false,
    });
  });

  it("formats integer paise in Indian grouping without floating-point division", () => {
    expect(formatPaiseToINR(0)).toBe("₹0");
    expect(formatPaiseToINR(5)).toBe("₹0.05");
    expect(formatPaiseToINR(49900)).toBe("₹499");
    expect(formatPaiseToINR(49900, { showDecimals: true })).toBe("₹499.00");
    expect(formatPaiseToINR(125050)).toBe("₹1,250.50");
    expect(formatPaiseToINR(10000000)).toBe("₹1,00,000");
    expect(formatPaiseToINR(12345678900)).toBe("₹12,34,56,789");
    expect(formatPaiseToINR(-150050)).toBe("−₹1,500.50");
    expect(formatPaiseToINR(Number.MAX_SAFE_INTEGER + 1)).toBe("—");
  });

  it("formats basis points and Asia/Kolkata dates safely", () => {
    expect(formatBpsToPercent(0)).toBe("0%");
    expect(formatBpsToPercent(500)).toBe("5%");
    expect(formatBpsToPercent(250)).toBe("2.5%");
    expect(formatBpsToPercent(125)).toBe("1.25%");
    expect(formatBpsToPercent(10001)).toBe("—");
    expect(formatBpsToPercent(-1)).toBe("—");

    expect(formatIstDate("2026-12-30")).toContain("2026");
    expect(formatIstDate("invalid")).toBe("—");
    expect(formatIstDate(null)).toBe("—");

    // 2026-12-31T20:00:00Z is 2027-01-01 01:30 IST.
    expect(formatIstTimestamp("2026-12-31T20:00:00Z")).toContain("2027");
    expect(formatIstTimestamp("not-a-date")).toBe("—");
    expect(formatIstTimestamp(null)).toBe("—");
  });
});
