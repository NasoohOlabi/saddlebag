import { summarize, type Entry, type EntryRecord, type Transaction } from "./ledger.ts";

type Count = Extract<Entry, { kind: "balance" }>;

function key({ account, currency }: Pick<Transaction, "account" | "currency">) {
  return JSON.stringify([account, currency === "SYP_OLD" ? "SYP" : currency]);
}

function cents(value: number) {
  return Math.round((value + Number.EPSILON) * 100);
}

export function reconcile(records: EntryRecord[], drafts: EntryRecord[], asOf: string, since?: string) {
  const saved = new Set(records.map(row => row.id));
  const waiting = drafts.filter(row => !saved.has(row.id));
  const counts = new Map<string, Count>();
  let last: Transaction | undefined;

  // Saved records are newest first. Drafts are appended in review order.
  for (const { entry } of records) {
    if (entry.kind === "transaction" && entry.date <= asOf &&
      (!last || entry.date > last.date || (entry.date === last.date && (entry.time ?? "") > (last.time ?? "")))) {
      last = entry;
    }
  }
  for (const { entry } of [...waiting].reverse().concat(records)) {
    if (entry.kind !== "balance" || entry.date > asOf || (since && entry.date < since)) continue;
    const id = key(entry);
    if ((counts.get(id)?.date ?? "") < entry.date) counts.set(id, entry);
  }

  function totals(source: EntryRecord[]) {
    const throughCount = source.filter(({ entry }) =>
      entry.kind === "transaction" && entry.date <= (counts.get(key(entry))?.date ?? ""));
    return new Map(summarize(throughCount).book.map(row => [key(row), row]));
  }

  const posted = totals(records);
  const changes = totals(waiting);
  const rows = [...counts].map(([id, entry]) => {
    const { account, date } = entry;
    const currency = entry.currency === "SYP_OLD" ? "SYP" as const : entry.currency;
    const count = cents(entry.currency === "SYP_OLD" ? entry.amount / 100 : entry.amount) / 100;
    const base = posted.get(id);
    const change = changes.get(id);
    const book = base?.amount ?? null;
    const pending = change?.amount ?? 0;
    const gap = book === null ? null : (cents(book) + cents(pending) - cents(count)) / 100;
    const estimated = Boolean(base?.includesEstimate || change?.includesEstimate);
    return { account, currency, date, count, book, pending, gap, estimated };
  });
  return { last, rows };
}
