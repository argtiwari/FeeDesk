export const sampleLedger = [
  { name: "Aarav Singh", fee: 150000, paid: 0 },
  { name: "Riya Patel", fee: 120000, paid: 120000 },
  { name: "Kabir Shah", fee: 150000, paid: 100000 },
  { name: "Ananya Rao", fee: 180000, paid: 180000 },
] as const satisfies readonly Entry[];

export type Entry = { name: string; fee: number; paid: number };

export function totals(rows: readonly Entry[]) {
  const collected = rows.reduce((sum, s) => sum + s.paid, 0);
  const total = rows.reduce((sum, s) => sum + s.fee, 0);
  return { collected, total, pending: total - collected };
}

// Only accept the specific balance reviewed. A repeated confirmation is stale.
export function applyPayment(
  rows: readonly Entry[],
  reviewed: Entry,
  amount: number,
) {
  if (
    !rows.includes(reviewed) ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    amount > reviewed.fee - reviewed.paid
  )
    return rows;
  return rows.map((row) =>
    row === reviewed ? { ...row, paid: row.paid + amount } : row,
  );
}
