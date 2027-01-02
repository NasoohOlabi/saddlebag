import type { EntryRecord } from "./ledger.ts";

const dayMs = 86_400_000;
type PaymentDay = { date: string; status: "logged" | "pending" | "missing" };

function utcDay(date: string) {
  const time = Date.parse(date + "T00:00:00Z");
  if (date.length !== 10 || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date)
    throw new RangeError("Expected a YYYY-MM-DD date");
  return time / dayMs;
}

function expenseDates(rows: EntryRecord[]) {
  const dates = new Set<string>();
  for (const { entry } of rows) {
    if (entry.kind === "transaction" && entry.category === "Expense" && entry.amount < 0)
      dates.add(entry.date);
  }
  return dates;
}

export function paymentDays(records: EntryRecord[], drafts: EntryRecord[], today: string, last: string | null) {
  const end = utcDay(today);
  const firstDue = last === null ? end - 6 : utcDay(last) + 1;
  const start = Math.min(end - 6, firstDue);
  const logged = expenseDates(records);
  const pending = expenseDates(drafts);
  let missing = 0;
  // Bound iteration by the validated UTC span, including every day of long gaps.
  const days = Array.from({ length: end - start + 1 }, (_, index): PaymentDay => {
    const day = start + index;
    const date = new Date(day * dayMs).toISOString().slice(0, 10);
    const status = logged.has(date) ? "logged" : pending.has(date) ? "pending" : "missing";
    if (day >= firstDue && status === "missing") missing++;
    return { date, status };
  });
  return { days, missing };
}

export function lastPaymentDate(records: EntryRecord[], date: string) {
  let lastPayment: string | null = null;
  for (const { entry } of records) {
    if (entry.kind === "transaction" && entry.category === "Expense" && entry.amount < 0 &&
      entry.date <= date && (!lastPayment || entry.date > lastPayment)) lastPayment = entry.date;
  }
  return lastPayment;
}
