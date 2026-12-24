import { it, expect } from "vitest";
import { plans, quote, monthlyEquivalent, annualSavings } from "./pricing";
import { enquiryLink } from "./enquiry";

it.each([
  [1, "Free"],
  [48, "Free"],
  [49, "Free"],
  [50, "Starter"],
  [249, "Starter"],
  [250, "Starter"],
  [251, "Growth"],
  [749, "Growth"],
  [750, "Growth"],
  [751, "Custom"],
  [10000, "Custom"],
] as const)("recommends the correct plan for %i students", (count, plan) => {
  for (const period of ["Monthly", "Yearly"] as const) {
    const q = quote(String(count), period);
    expect(q?.count).toBe(count);
    if (plan === "Custom") expect(q).toEqual({ count, plan: null });
    else expect(q?.plan?.name).toBe(plan);
  }
});
it.each([
  "",
  "0",
  "00",
  "-1",
  "2.5",
  "3.0",
  "+1",
  " 1",
  "1e2",
  "9a",
  "Infinity",
  "1,000",
  "99999999999999999",
])("rejects invalid student input %j", (value) => {
  expect(quote(value, "Monthly")).toBeNull();
});
it("computes rates from integer paise, rounding only the final estimate", () => {
  expect(plans.map(annualSavings)).toEqual([0, 98900, 198900]);
  expect(plans.map(monthlyEquivalent)).toEqual([0, 41658, 83325]);
  expect(quote("200", "Monthly")).toMatchObject({
    perStudent: 250,
    perDay: 1663,
    savings: 98900,
  });
  expect(quote("200", "Yearly")).toMatchObject({
    perStudent: 208,
    perDay: 1389,
    savings: 98900,
  });
  expect(quote("750", "Yearly")).toMatchObject({
    perStudent: 111,
    perDay: 2778,
    savings: 198900,
  });
  for (const b of ["Monthly", "Yearly"] as const)
    expect(quote("49", b)).toMatchObject({
      perStudent: 0,
      perDay: 0,
      savings: 0,
    });
});
it("omits WhatsApp for missing or malformed configuration and encodes user-initiated enquiries", () => {
  for (const v of [
    undefined,
    "",
    "0",
    "1234",
    "12345678?text=abc",
    "invalid",
    "+123 456 789",
  ])
    expect(enquiryLink(v)).toBeNull();
  const digits = "1".repeat(12);
  const url = new URL(enquiryLink("+" + digits, "Starter", 200)!);
  expect(url.origin + url.pathname).toBe("https://wa.me/" + digits);
  expect(url.searchParams.get("text")).toBe(
    "Hello MyFeeDesk,\nI am interested in the Starter plan.\nMy institute has approximately 200 students.\nPlease share more details.",
  );
  expect(enquiryLink(digits, "Custom", 10000)).toContain("10000%20students");
});
