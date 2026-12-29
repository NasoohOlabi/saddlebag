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

export function recurringAnalysis(plans: Recurring[], asOf: string) {
  const end = new Date(asOf);
  end.setUTCDate(end.getUTCDate() + 30);
  const until = end.toISOString().slice(0, 10);
  const renewals: Recurring[] = [];
  for (const plan of plans) {
    // A stale date needs confirmation before we project more renewals.
    if (!plan.nextDue || plan.nextDue < asOf) continue;
    let current = plan;
    while (current.nextDue && current.nextDue < until) {
      renewals.push(current);
      current = advance(current, current.nextDue);
    }
  }
  const pastDue = plans.filter(p => p.nextDue && p.nextDue < asOf);
  const undated = plans.filter(p => !p.nextDue);
  function totals(rows: Recurring[], factor: (p: Recurring) => number) {
    return [...new Set(rows.map(p => p.currency))].map(currency => {
      const group = rows.filter(p => p.currency === currency);
      const amount = group.reduce((sum, p) => sum + p.amount * factor(p), 0);
      return { currency, amount: Math.round(amount * 100) / 100, estimated: group.some(p => p.amountEstimated) };
    });
  }
  return {
    asOf, untilExclusive: until, renewalCount: renewals.length,
    next30Days: totals(renewals, () => 1),
    pastDueCount: pastDue.length, pastDueOnce: totals(pastDue, () => 1),
    undatedCount: undated.length,
    monthlyBudget: monthlyTotals(plans),
    annualBudget: totals(plans, p => p.interval === "Annual" ? 1 : 12),
  };
}
