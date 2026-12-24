import { expect, it } from "vitest";
import { applyPayment, sampleLedger, totals } from "./sample-register";
import { parseAmount } from "./demo";

it("reconciles multiple payments, rejects repeat confirmations and preserves the reset snapshot", () => {
  const original = { total: 600000, collected: 400000, pending: 200000 };
  expect(totals(sampleLedger)).toEqual(original);
  const partial = applyPayment(sampleLedger, sampleLedger[0], 100000);
  expect(totals(partial)).toEqual({
    total: 600000,
    collected: 500000,
    pending: 100000,
  });
  expect(partial[0].paid).toBe(100000);
  const next = applyPayment(partial, partial[0], 1);
  expect(applyPayment(next, partial[0], 1)).toBe(next);
  expect(applyPayment(next, next[0], 50000)).toBe(next);
  const full = applyPayment(next, next[0], 49999);
  const settled = applyPayment(full, full[2], 50000);
  expect(totals(settled)).toEqual({
    total: 600000,
    collected: 600000,
    pending: 0,
  });
  expect(applyPayment(settled, settled[0], 1)).toBe(settled);
  expect(totals(sampleLedger)).toEqual(original);
  expect(sampleLedger[0].paid).toBe(0);
});
it("validates amounts against the remaining balance before and during simulation", () => {
  const kabir = sampleLedger[2];
  const due = kabir.fee - kabir.paid;
  expect(parseAmount("499.99", due)).toBe(49999);
  for (const value of ["", "0", "-1", "500.01", "2.009", "1e2", "2.", "NaN"])
    expect(typeof parseAmount(value, due)).toBe("string");
  for (const amount of [0, -1, 50001, 1.5, NaN, Infinity])
    expect(applyPayment(sampleLedger, kabir, amount)).toBe(sampleLedger);
});
