export type Plan = {
  name: string;
  monthlyPaise: number;
  annualPaise?: number;
  students: number;
  accounts: string;
  benefits: string[];
  recommended?: boolean;
};
export const plans: Plan[] = [
  {
    name: "Free",
    monthlyPaise: 0,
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
