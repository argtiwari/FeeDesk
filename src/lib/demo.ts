export const academy = {
  name: "The Hunt Football Academy",
  logo: "/academy.svg",
  user: "Neha Kapoor",
  role: "Institute Admin",
};
export const batches = [
  "U-16 (Boys)",
  "U-15 (Girls)",
  "U-13 (Boys)",
  "U-13 (Girls)",
  "U-11 (Boys)",
];
export const fees = [400000, 350000, 300000, 300000, 250000];
export const methods = ["Cash", "UPI", "Bank"] as const;
export type Method = (typeof methods)[number];
export const statuses = ["Paid", "Partial", "Due"] as const;
export type Student = {
  name: string;
  id: string;
  mobile: string;
  batch: string;
  active: boolean;
  previous: number;
  current: number;
  balance: number;
  months: number;
  status: (typeof statuses)[number];
};
export type Payment = {
  student: Student;
  method: Method;
  amount: number;
  days: number;
  time: string;
};

export function businessDate() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
}
// Date-only values are anchored at UTC midnight after selecting the Indian business day.
export function label(
  day: string,
  offset = 0,
  format: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
  months = 0,
) {
  const date = new Date(day);
  if (months) date.setUTCMonth(date.getUTCMonth() - months, 1);
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toLocaleDateString("en-IN", { ...format, timeZone: "UTC" });
}
export function age(day: string, months: number) {
  const date = new Date(day);
  date.setUTCMonth(date.getUTCMonth() - months + 1, 1);
  return (Date.parse(day) - date.getTime()) / 86400000 + 1;
}
const indianNumber = new Intl.NumberFormat("en-IN");
export function money(paise: number) {
  const fraction = paise % 100;
  return (
    "₹" +
    indianNumber.format(BigInt(paise) / 100n) +
    (fraction ? "." + String(fraction).padStart(2, "0") : "")
  );
}
export function parseAmount(value: string, limit: number) {
  if (!value) return "Enter a payment amount.";
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    return "Use a positive amount with up to two decimal places.";
  const [whole, part = ""] = value.split(".");
  const amount = Number(whole + part.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount > limit)
    return "Amount exceeds " + money(limit) + ".";
  return amount || "Enter more than ₹0.";
}
export function matches(s: Student, search: string) {
  const q = search.trim().toLowerCase();
  return (
    s.name.toLowerCase().includes(q) ||
    s.id.toLowerCase().includes(q) ||
    (/\d/.test(q) && ("91" + s.mobile).includes(q.replace(/[ +()-]/g, "")))
  );
}
export function sum(items: Payment[]) {
  return items.reduce((total, p) => total + p.amount, 0);
}
const names =
  "Aarav Singh,Vihaan Sharma,Ananya Rao,Aditya Verma,Riya Desai,Kabir Mehta,Ishaan Gupta,Myra Patel,Arjun Iyer,Saanvi Shah,Rohan Das,Diya Nair".split(
    ",",
  );
const firstNames =
  "Dev Aman Tara Varun Nisha Ayush Raj Kiara Ishan Mira Jai Pooja Vikram Om Asha Ravi Sneha Yash Karan Jiya Samar Meera Aryan Kavya Rishi Manu Nina Prem Siya Tejas Ved Sara Dhruv Neha Ritik Maya Harsh Neil Isha Aman Nidhi Sahil Raghav Sia Arnav Jaya Pranav Isha Ayan Raj".split(
    " ",
  );
const lastNames = [
  "Jain",
  "Bose",
  "Kapoor",
  "Reddy",
  "Malik",
  "Kumar",
  "Joshi",
  "Menon",
  "Gill",
  "Khan",
];
const schedule = [5, 3, 6, 2, 4, 3, 5, 2, 4, 3, 6, 2, 3, 4];
const days = schedule.flatMap((count, offset) =>
  Array<number>(count).fill(offset),
);
export function demo(day: string) {
  const payments: Payment[] = [];
  const students: Student[] = Array.from({ length: 62 }, (_, i) => {
    const name =
      i < names.length
        ? names[i]
        : firstNames[i - 12] + " " + lastNames[Math.floor(i / 12)];
    const batch = [0, 2, 1, 4, 3, 0, 2, 3, 4, 1, 0, 3][i % 12];
    const active = i < 60;
    const fee = active ? fees[batch] : 0;
    const daysAgo = days[i];
    const paid = daysAgo === undefined ? 0 : i % 4 === 0 ? fee - 100000 : fee;
    const current = fee - (daysAgo < Number(day.slice(-2)) ? paid : 0);
    // Older unpaid instalments are independent of the latest month's collection.
    const previous = active && i % 3 === 0 ? fee - (i % 5) * 25000 : 0;
    const months = previous ? 2 + (i % 4) : 0;
    const balance = previous + current;
    const student: Student = {
      name,
      id: "HFA" + (1001 + i),
      mobile: "00000" + (10001 + i),
      batch: batches[batch],
      active,
      current,
      previous,
      months,
      balance,
      status: !balance ? "Paid" : current < fee ? "Partial" : "Due",
    };
    if (paid)
      payments.push({
        student,
        amount: paid,
        days: daysAgo,
        method: methods[[1, 0, 1, 2, 0, 1, 2, 1, 0][i % 9]],
        time: [
          "4:32 pm",
          "3:47 pm",
          "2:26 pm",
          "12:18 pm",
          "11:03 am",
          "9:15 am",
        ][i - days.indexOf(daysAgo)],
      });
    return student;
  });
  const overdue = students
    .filter((s) => s.previous)
    .sort((a, b) => b.previous - a.previous);
  const monthly = payments.filter((p) => p.days < Number(day.slice(-2)));
  return {
    day,
    students,
    payments,
    monthly,
    overdue,
    today: sum(payments.filter((p) => !p.days)),
    outstanding: students.reduce((t, s) => t + s.balance, 0),
  };
}

// One row per student. A month narrows the displayed balance to that instalment.
export const pendingViews = [
  "Overdue",
  "All outstanding",
  "Partial payment",
  "30+ days overdue",
  "60+ days overdue",
  "90+ days overdue",
] as const;
export function pendingRows(
  students: Student[],
  day: string,
  view: string,
  month: string,
) {
  const overdueOnly = view !== "All outstanding" && view !== "Partial payment";
  const threshold = Number.parseInt(view, 10) || 0;
  return students
    .flatMap((student) => {
      const { previous, current, months, status } = student;
      if (view === "Partial payment" && status !== "Partial") return [];
      const late = !month || month === String(months) ? previous : 0;
      const now = !overdueOnly && (!month || month === "0") ? current : 0;
      const days = late ? age(day, months) : 0;
      if (days < threshold || !(late + now)) return [];
      return [{ student, days, late, now, amount: late + now }];
    })
    .sort((a, b) => b.amount - a.amount);
}
