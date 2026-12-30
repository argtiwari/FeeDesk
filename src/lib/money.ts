// Pure integer-paise parsing and formatting utilities for production routes.
// Zero floating-point arithmetic. Zero dependency on prototype fixtures.

export const MAX_SAFE_PAISE = Number.MAX_SAFE_INTEGER;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const UNSIGNED_INT_RE = /^(0|[1-9]\d*)$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Strictly parses a PostgreSQL integer/bigint JSON value into a non-negative
 * JavaScript safe integer. Accepts integer numbers or canonical digit strings.
 * Rejects floats, negatives, NaN, Infinity, scientific notation, and unsafe ints.
 */
export function parsePaiseValue(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!UNSIGNED_INT_RE.test(trimmed)) return null;
    try {
      const bi = BigInt(trimmed);
      if (bi < 0n || bi > MAX_SAFE_BIGINT) return null;
      return Number(bi);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Strictly parses a PostgreSQL bigint counter/version/count into a safe integer.
 */
export function parsePgBigInt(
  value: unknown,
  opts?: { min?: number; max?: number },
): number | null {
  const n = parsePaiseValue(value);
  if (n === null) return null;
  if (opts?.min !== undefined && n < opts.min) return null;
  if (opts?.max !== undefined && n > opts.max) return null;
  return n;
}

export type ParseRupeesResult =
  { ok: true; paise: number } | { ok: false; error: string };

/**
 * Parses a human-entered INR string (e.g. "1,250.50", "₹499", "0.05") into
 * integer paise using pure string + BigInt arithmetic (never parseFloat).
 */
export function parseRupeesToPaise(raw: string): ParseRupeesResult {
  const cleaned = raw.trim().replace(/^₹\s*/, "").replace(/,/g, "");
  if (!cleaned) {
    return { ok: false, error: "Enter an amount in rupees." };
  }
  if (cleaned.startsWith("-")) {
    return { ok: false, error: "Amount cannot be negative." };
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    return {
      ok: false,
      error: "Enter a valid non-negative amount with up to 2 decimal places.",
    };
  }
  const rupeesPart = match[1];
  const fractionPart = (match[2] ?? "").padEnd(2, "0");
  try {
    const paiseBig = BigInt(rupeesPart) * 100n + BigInt(fractionPart);
    if (paiseBig > MAX_SAFE_BIGINT) {
      return { ok: false, error: "Amount exceeds supported limit." };
    }
    return { ok: true, paise: Number(paiseBig) };
  } catch {
    return { ok: false, error: "Enter a valid amount." };
  }
}

function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${lastThree}`;
}

/**
 * Formats integer paise as INR using Indian digit grouping without any
 * floating-point division (pure BigInt quotient/remainder).
 */
export function formatPaiseToINR(
  paise: number,
  options?: { showDecimals?: boolean },
): string {
  if (!Number.isSafeInteger(paise)) return "—";
  const negative = paise < 0;
  const abs = BigInt(Math.abs(paise));
  const rupees = abs / 100n;
  const rem = abs % 100n;
  const formattedRupees = groupIndianDigits(rupees.toString());
  const prefix = negative ? "−₹" : "₹";
  if (options?.showDecimals || rem > 0n) {
    return `${prefix}${formattedRupees}.${rem.toString().padStart(2, "0")}`;
  }
  return `${prefix}${formattedRupees}`;
}

/**
 * Formats basis points (0..10000) as a clean percentage using integer math.
 */
export function formatBpsToPercent(bps: number): string {
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) return "—";
  const whole = Math.trunc(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return `${whole}%`;
  const fracStr = frac.toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}.${fracStr}%`;
}

/**
 * Formats a YYYY-MM-DD business date in en-IN locale without timezone drift.
 */
export function formatIstDate(isoDate: string | null | undefined): string {
  if (!isoDate || !ISO_DATE_RE.test(isoDate)) return "—";
  const [y, m, d] = isoDate.split("-").map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (Number.isNaN(utcMidday.getTime())) return "—";
  return utcMidday.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Formats an ISO timestamptz value strictly in Asia/Kolkata.
 */
export function formatIstTimestamp(isoTs: string | null | undefined): string {
  if (!isoTs) return "—";
  const date = new Date(isoTs);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}
