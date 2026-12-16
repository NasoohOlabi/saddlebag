import type { Transaction } from "./ledger.ts";

export type FlowCurrency = "USD" | "SYP";
export type FlowTotal = { amount: number; estimated: boolean };

function emptyMonth() {
  return {
    incoming: { amount: 0, estimated: false },
    outgoing: { amount: 0, estimated: false },
    accounts: new Map<string, FlowTotal>(),
  };
}

export function groupCashFlow(transactions: Transaction[]) {
  const currencies = { USD: new Map<string, ReturnType<typeof emptyMonth>>(), SYP: new Map<string, ReturnType<typeof emptyMonth>>() };
  for (const transaction of transactions) {
    if (transaction.category !== "Income" && transaction.category !== "Expense") continue;
    const months = currencies[transaction.currency === "USD" ? "USD" : "SYP"];
    const month = transaction.date.slice(0, 7);
    const amount = Math.abs(transaction.amount) / (transaction.currency === "SYP_OLD" ? 100 : 1);
    const totals = months.get(month) ?? emptyMonth();
    const direction = transaction.amount > 0 ? totals.incoming : totals.outgoing;
    direction.amount += amount;
    direction.estimated ||= Boolean(transaction.amountEstimated);
    if (transaction.amount < 0) {
      const account = totals.accounts.get(transaction.account) ?? { amount: 0, estimated: false };
      account.amount += amount;
      account.estimated ||= Boolean(transaction.amountEstimated);
      totals.accounts.set(transaction.account, account);
    }
    months.set(month, totals);
  }
  return currencies;
}

export function cashFlowHistory(months: ReturnType<typeof groupCashFlow>[FlowCurrency], month: string) {
  const end = new Date(`${month}-01T00:00:00Z`);
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(end);
    date.setUTCMonth(end.getUTCMonth() - 5 + index);
    const key = date.toISOString().slice(0, 7);
    return { key, totals: months.get(key) ?? emptyMonth() };
  }).filter(({ key }) => !key.startsWith("-"));
}
