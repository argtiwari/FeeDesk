import { expect, it } from "vitest";
import { demo, methods, money, parseAmount, sum, age } from "./demo";
it.each(["2026-01-01", "2028-03-04", "2026-12-23"])(
  "reconciles demo records on %s",
  (day) => {
    const d = demo(day);
    expect(d.today).toBe(1400000);
    expect(d.monthly.every((p) => p.days < Number(day.slice(-2)))).toBe(true);
    expect(sum(d.monthly)).toBe(
      methods.reduce(
        (n, m) => n + sum(d.monthly.filter((p) => p.method === m)),
        0,
      ),
    );
    expect(d.outstanding).toBe(
      d.overdue.reduce((n, s) => n + s.previous, 0) +
        d.students.reduce((n, s) => n + s.current, 0),
    );
    expect(
      d.students.every(
        (s) =>
          s.balance === s.previous + s.current &&
          Number.isSafeInteger(s.balance),
      ),
    ).toBe(true);
    expect(d.overdue.every((s) => age(day, s.months) > 0)).toBe(true);
  },
);
it("handles paise exactly", () => {
  expect(money(12345607)).toBe("₹1,23,456.07");
  expect(parseAmount("0.05", 5)).toBe(5);
  expect(parseAmount("1200.5", 150000)).toBe(120050);
  for (const value of ["", "-1", "1.234", "abc", "0", "1e2", "5.01"])
    expect(typeof parseAmount(value, 500)).toBe("string");
});
