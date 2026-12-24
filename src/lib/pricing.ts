export type Plan = {
  name: string;
  monthlyPaise: number;
  annualPaise: number;
  students: number;
  accounts: string;
  benefits: string[];
  recommended?: boolean;
};
export const plans: Plan[] = [
  {
    name: "Free",
    monthlyPaise: 0,
    annualPaise: 0,
    students: 49,
    accounts: "1 admin account",
    benefits: [
      "Student management",
      "Fee collection",
      "Pending fees",
      "Basic reports",
      "CSV data export",
      "PDF receipts",
      "Manual WhatsApp reminders",
      "Powered by MyFeeDesk receipt branding",
    ],
  },
  {
    name: "Starter",
    monthlyPaise: 49900,
    annualPaise: 499900,
    students: 250,
    accounts: "1 admin and 1 accountant",
    recommended: true,
    benefits: [
      "Everything in Free",
      "Custom receipt branding",
      "Bulk student import",
    ],
  },
  {
    name: "Growth",
    monthlyPaise: 99900,
    annualPaise: 999900,
    students: 750,
    accounts: "1 admin and 3 accountants",
    benefits: ["Everything in Starter", "Advanced reports", "Priority support"],
  },
];

export type Billing = "Monthly" | "Yearly";
export const planLimit = plans[plans.length - 1].students;
export function annualSavings(plan: Plan) {
  return plan.monthlyPaise * 12 - plan.annualPaise;
}

// Round only the final estimate, half up to the nearest paise.
function estimate(paise: number, units: number) {
  const divisor = BigInt(units);
  return Number((BigInt(paise) + divisor / 2n) / divisor);
}
export function monthlyEquivalent(plan: Plan) {
  return estimate(plan.annualPaise, 12);
}

export function quote(value: string, billing: Billing) {
  const count = Number(value);
  if (
    !/^\d+$/.test(value) ||
    value.length > 15 ||
    !Number.isSafeInteger(count) ||
    count < 1
  )
    return null;
  const plan = plans.find((p) => count <= p.students);
  if (!plan) return { count, plan: null };
  const yearly = billing === "Yearly";
  const cost = yearly ? plan.annualPaise : plan.monthlyPaise;
  const months = yearly ? 12 : 1;
  return {
    count,
    plan,
    perStudent: estimate(cost, months * count),
    perDay: estimate(cost, months * 30),
    savings: annualSavings(plan),
  };
}
