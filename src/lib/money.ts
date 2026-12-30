// Pure integer-paise parsing, date validation and formatting utilities.
// Zero floating-point arithmetic. Zero dependency on prototype fixtures.

export const MAX_SAFE_PAISE = Number.MAX_SAFE_INTEGER;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const UNSIGNED_INT_RE = /^(0|[1-9]\d*)$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
// Valid ungrouped integer OR strict Indian comma grouping (e.g. 1,000 or 12,34,56,789).
const INDIAN_GROUPED_INT_RE = /^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})$/;

/**
 * Returns today's business date (YYYY-MM-DD) in Asia/Kolkata.
 */
export function todayInKolkata(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Verifies a YYYY-MM-DD string represents a real Gregorian calendar date
 * (rejects e.g. 2026-02-30, 2025-02-29, 2026-13-01, 2026-04-31).
 */
export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Verifies an ISO 8601 timestamptz string with explicit offset/Z and real calendar date.
 */
export function isValidTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!ISO_TIMESTAMP_RE.test(value)) return false;
  const datePart = value.slice(0, 10);
  if (!isValidCalendarDate(datePart)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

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
 * Parses a human-entered INR string (e.g. "1,25,000.50", "₹499", "0.05") into
 * integer paise using pure string + BigInt arithmetic (never parseFloat).
 * Validates strict Indian comma grouping BEFORE stripping separators.
 */
export function parseRupeesToPaise(raw: string): ParseRupeesResult {
  const withoutSymbol = raw.trim().replace(/^₹\s*/, "");
  if (!withoutSymbol) {
    return { ok: false, error: "Enter an amount in rupees." };
  }
  if (withoutSymbol.startsWith("-")) {
    return { ok: false, error: "Amount cannot be negative." };
  }
  const parts = withoutSymbol.split(".");
  if (parts.length > 2) {
    return {
      ok: false,
      error: "Enter a valid non-negative amount with up to 2 decimal places.",
    };
  }
  const [rupeesRaw, fractionRaw] = parts;
  if (!rupeesRaw || !INDIAN_GROUPED_INT_RE.test(rupeesRaw)) {
    return {
      ok: false,
      error:
        "Use digits only or valid Indian comma grouping (for example, 1,25,000.50).",
    };
  }
  if (fractionRaw !== undefined && !/^\d{1,2}$/.test(fractionRaw)) {
    return {
      ok: false,
      error: "Enter up to 2 decimal digits after the decimal point.",
    };
  }
  const rupeesDigits = rupeesRaw.replace(/,/g, "");
  const fractionPart = (fractionRaw ?? "").padEnd(2, "0");
  try {
    const paiseBig = BigInt(rupeesDigits) * 100n + BigInt(fractionPart);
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
 * Formats a validated YYYY-MM-DD business date in en-IN locale without timezone drift.
 */
export function formatIstDate(isoDate: string | null | undefined): string {
  if (!isValidCalendarDate(isoDate)) return "—";
  const [y, m, d] = isoDate.split("-").map(Number);
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return utcMidday.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Formats a validated ISO timestamptz value strictly in Asia/Kolkata.
 */
export function formatIstTimestamp(isoTs: string | null | undefined): string {
  if (!isValidTimestamp(isoTs)) return "—";
  const date = new Date(isoTs);
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}
