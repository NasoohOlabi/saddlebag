import type { EntryRecord, Recurring } from "./ledger.ts";

export function advance(plan: Recurring, paid: string): Recurring {
  const date = new Date(plan.nextDue ?? paid);
  const anchorDay = plan.anchorDay ?? date.getUTCDate();
  if (plan.interval === "30 days") date.setUTCDate(date.getUTCDate() + 30);
  else {
    date.setUTCMonth(date.getUTCMonth() + (plan.interval === "Annual" ? 12 : 1), 1);
    const end = new Date(date);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(anchorDay, end.getUTCDate()));
  }
  return { ...plan, lastPaid: paid, anchorDay, nextDue: date.toISOString().slice(0, 10) };
}

export function schedules(records: EntryRecord[]) {
  return records.flatMap(({ id, entry }) => entry.kind === "recurring" ? [{ id, entry }] : [])
    .sort((a, b) => (a.entry.nextDue ?? "z").localeCompare(b.entry.nextDue ?? "z"));
}

export function monthlyTotals(plans: Recurring[]) {
  const sums = new Map<string, number>();
  for (const plan of plans) {
    // The original workbook budgets one 30-day renewal per month.
    const monthly = plan.interval === "Annual" ? plan.amount / 12 : plan.amount;
    sums.set(plan.currency, (sums.get(plan.currency) ?? 0) + monthly);
  }
  return Array.from(sums, ([currency, value]) => ({ currency, amount: Math.round(value * 100) / 100 }));
}
