import { z } from "zod";

const label = z.string().trim().min(1).max(180);
const note = z.string().trim().max(2000).optional();
export const currency = z.enum(["USD", "SYP", "SYP_OLD"]);
const amount = z.number().finite().max(1e12).min(-1e12);
const positive = amount.positive();
const date = z.iso.date();
export const karat = z.enum(["21K", "24K", "22K", "18K"]);
export const exchangeQuote = z.object({
  kind: z.literal("exchangeQuote"), date, buy: positive, sell: positive,
});

export const transaction = z.object({
  kind: z.literal("transaction"),
  date,
  time: z.iso.time({ precision: -1 }).optional(),
  dateBasis: z.enum(["approximate", "posted"]).optional(),
  description: label,
  account: label,
  amount: amount.refine(value => value !== 0),
  amountEstimated: z.literal(true).optional(),
  currency,
  category: z.enum(["Income", "Expense", "Transfer", "Opening balance", "Adjustment", "Other"]),
  note,
});
export const goldQuote = z.object({
  kind: z.literal("quote"), date, karat, usdPerGram: positive.max(100000),
  source: z.url({ protocol: /^https$/ }).max(400).optional(), note,
});
export const recurring = z.object({
  kind: z.literal("recurring"), description: label, amount: positive, currency,
  interval: z.enum(["Monthly", "30 days", "Annual"]),
  lastPaid: date.optional(), nextDue: date.optional(), anchorDay: z.number().int().min(1).max(31).optional(),
  amountEstimated: z.literal(true).optional(), account: label.optional(), note,
});
export type Recurring = z.infer<typeof recurring>;

export const entry = z.discriminatedUnion("kind", [
  transaction, recurring,
  z.object({ kind: z.literal("balance"), date, account: label, amount, currency, note }),
  z.object({
    kind: z.literal("gold"), description: label, karat, grams: positive.max(100000),
    purchasedOn: date.nullable(), recordedOn: date,
    costUsd: positive.nullable(), approximate: z.boolean().default(false), note,
  }),
  goldQuote,
  exchangeQuote,
  z.object({ kind: z.literal("pendingIncome"), period: label, description: label, amount: positive, currency, note }),
]);
export const archive = z.object({
  workbook: label,
  tab: label,
  rows: z.array(z.array(z.union([z.string().max(20000), z.number(), z.boolean(), z.null()])).max(60)).max(1500),
});
export const importData = z.object({
  entries: z.array(z.object({ key: label, entry })).max(3000),
  archives: z.array(archive).max(30),
});

export type Entry = z.infer<typeof entry>;
export type Transaction = z.infer<typeof transaction>;
export type EntryRecord = { id: string; entry: Entry };
export type Archive = z.infer<typeof archive>;
export type GoldPosition = {
  id: string;
  lot: Extract<Entry, { kind: "gold" }>;
  quote: Extract<Entry, { kind: "quote" }> | null;
  valueUsd: number | null;
  changeUsd: number | null;
};

function cents(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function summarize(records: EntryRecord[], marketQuotes: z.infer<typeof goldQuote>[] = []) {
  const balances = new Map<string, Extract<Entry, { kind: "balance" }>>();
  const quotes = new Map<string, Extract<Entry, { kind: "quote" }>>();
  const book = new Map<string, { account: string; currency: "USD" | "SYP"; amount: number; includesEstimate?: true }>();
  const lots: GoldPosition[] = [];

  for (const { entry } of records) {
    if (entry.kind === "balance") {
      const key = JSON.stringify([entry.account, entry.currency]);
      if ((balances.get(key)?.date ?? "") < entry.date) balances.set(key, entry);
    }
    if (entry.kind === "quote" && (quotes.get(entry.karat)?.date ?? "") < entry.date) {
      quotes.set(entry.karat, entry);
    }
    if (entry.kind === "transaction") {
      const denomination = entry.currency === "SYP_OLD" ? "SYP" : entry.currency;
      const key = JSON.stringify([entry.account, denomination]);
      const previous = book.get(key);
      const normalized = entry.currency === "SYP_OLD" ? entry.amount / 100 : entry.amount;
      book.set(key, {
        account: entry.account, currency: denomination, amount: (previous?.amount ?? 0) + normalized,
        ...(entry.amountEstimated || previous?.includesEstimate ? { includesEstimate: true } : {}),
      });
    }
  }
  for (const quote of marketQuotes) {
    if ((quotes.get(quote.karat)?.date ?? "") < quote.date) quotes.set(quote.karat, quote);
  }
  for (const { entry, id } of records) {
    if (entry.kind !== "gold") continue;
    const quote = quotes.get(entry.karat) ?? null;
    const valueUsd = quote ? cents(entry.grams * quote.usdPerGram) : null;
    const changeUsd = valueUsd !== null && entry.costUsd !== null ? cents(valueUsd - entry.costUsd) : null;
    lots.push({ id, lot: entry, quote, valueUsd, changeUsd });
  }
  return {
    balances: [...balances.values()],
    book: [...book.values()].map(item => ({ ...item, amount: cents(item.amount) })),
    gold: lots,
  };
}
