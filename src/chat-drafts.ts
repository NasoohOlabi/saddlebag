import { z } from "zod";
import { entry, transaction, type Entry, type EntryRecord } from "./ledger.ts";
import { today, money } from "./format.ts";
import type { Message } from "./agent.ts";

export const pending = z.array(z.object({ id: z.string().min(1), entry }));

export function restoreChat(raw: string | null, records: EntryRecord[]) {
  const data = JSON.parse(raw ?? "[]");
  const messages: Message[] = Array.isArray(data) ? data : data.messages;
  if (!Array.isArray(messages)) throw new Error("Invalid chat");
  return { messages, drafts: pending.parse(data.drafts ?? []).filter(d => !records.some(r => r.id === d.id)) };
}

export function describe(value: Entry) {
  if (value.kind === "transaction")
    return [value.description, money(value.currency, value.amount), value.account, value.date, value.category].join(" · ");
  return Object.values(value).filter(Boolean).join(" · ");
}

export function quickExpense(text: string, date = today()) {
  const match = /^(\$)?(\d+(?:\.\d{1,2})?)\s+(?:(usd|dollars?|syp|دولار)\s+)?(?:for\s+)?([a-z\u0621-\u064a][a-z\u0621-\u064a '-]*?)(?:\s+(usd|dollars?|syp|دولار))?$/iu.exec(text.trim());
  if (!match) return;
  const [, dollar, amount, prefix, description, suffix] = match;
  if (/\b(transfer|exchange|income|received|salary|refund|yesterday|tomorrow|to|from|old|usd|syp|dollars?)\b/i.test(description)) return;
  const usd = dollar || /^(usd|dollars?|دولار)$/i.test(prefix || suffix || "");
  const parsed = transaction.safeParse({ kind: "transaction", date, category: "Expense", description,
    amount: -Number(amount), currency: usd ? "USD" : "SYP", account: usd ? "Cash USD" : "Cash SYP" });
  return parsed.data;
}

export function matchingEntry(a: Entry, b: Entry) {
  return a.kind === "transaction" && b.kind === "transaction" && a.date === b.date &&
    a.currency === b.currency && a.amount === b.amount && a.account.toLowerCase() === b.account.toLowerCase() &&
    a.description.toLowerCase() === b.description.toLowerCase();
}

export function localDrafts(messages: Message[], records: EntryRecord[], drafts: EntryRecord[]) {
  const prompt = messages.at(-1)?.content ?? "";
  const recover = /\b(fix|recover|missed|forgot|fucked up|log (them|these|all))\b/i.test(prompt)
    && !/\b(transfer|exchange|usd|dollars?)\b/i.test(prompt);
  let lastReview = messages.length - 1;
  while (lastReview >= 0 && !messages[lastReview].reviewOutcome) lastReview--;
  const source = recover ? messages.slice(lastReview + 1, -1).filter(m => m.role === "user") : messages.slice(-1);
  if (source.some(m => m.photo || m.receipt)) return;
  const items = source.flatMap(m => m.content.split(/\n|[,;]\s+/).filter(s => s.trim()).map(s => {
    const item = quickExpense(s, m.date);
    if (item && recover && !m.date) {
      // Older chat messages have no timestamp. Check previous days before proposing a repeat.
      const prior = records.find(r => r.entry.kind === "transaction" &&
        matchingEntry({ ...item, date: r.entry.date }, r.entry));
      if (prior?.entry.kind === "transaction") return prior.entry;
    }
    return item;
  }));
  if (!recover && items.some(item => !item)) return;
  const entries: Entry[] = [];
  const lines: string[] = [];
  for (const item of items) {
    if (!item) continue;
    const saved = records.find(r => matchingEntry(item, r.entry));
    const waiting = drafts.some(r => matchingEntry(item, r.entry)) || entries.some(e => matchingEntry(item, e));
    if (saved || waiting) lines.push((saved ? "Already recorded: " : "In review: ") + describe(item));
    else entries.push(item);
  }
  if (!entries.length && !lines.length) return;
  if (entries.length) lines.push(`${entries.length} expense ${entries.length === 1 ? "draft" : "drafts"} ready for review.`);
  if (recover && messages.slice(lastReview + 1).some(m => /\b(transfer|exchange|convert)\b/i.test(m.content)))
    lines.push("I also found an exchange request. What amount did you receive in new SYP? I need that to check both sides of the transfer.");
  return { entries, content: lines.join("\n") };
}
