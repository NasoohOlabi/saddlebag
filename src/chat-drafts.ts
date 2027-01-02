import { sessionSchema } from "./recall.ts";
import { z } from "zod";
import { entry, transaction, type Entry, type EntryRecord } from "./ledger.ts";
import { today, money } from "./format.ts";
import { chatModels, efforts, type Message } from "./agent.ts";
import { localAnswer } from "./local-answers.ts";

export const chatHistory = "assistant.history";
export const pending = z.array(z.object({ id: z.string().min(1), entry }));
const audio = z.string().regex(/^chat-[a-f0-9-]+\.wav$/);
const outgoingMessage = z.object({
  role: z.literal("user"), content: z.string(), date: z.iso.date(),
  photo: z.string().regex(/^chat-[a-f0-9-]+\.jpg$/).optional(), receipt: z.string().optional(),
  audio: z.union([audio, z.array(audio)]).optional(),
  // Absent on older submissions. Null means the user edited the pending
  // message, so the next Send should pick up the current chat settings.
  preferences: z.object({ model: z.enum(chatModels), effort: z.enum(efforts), fast: z.boolean() }).nullish(),
});
export type Outgoing = z.infer<typeof outgoingMessage>;

// Keep the price and model of a submitted message across restarts. A pending
// message from before Fast mode never opted in to the higher rate.
export function preferencesForSend(message: Outgoing, previous: Outgoing | undefined,
  current: NonNullable<Outgoing["preferences"]>) {
  if (!previous || previous.preferences === null || previous.content !== message.content || previous.photo !== message.photo)
    return current;
  return previous.preferences ?? { ...current, fast: false };
}

export function restoreChat(raw: string | null, records: EntryRecord[]) {
  const data = JSON.parse(raw ?? "[]");
  const messages: Message[] = Array.isArray(data) ? data : data.messages;
  if (!Array.isArray(messages)) throw new Error("Invalid chat");
  const outgoing = outgoingMessage.optional().parse(data.outgoing);
  return { session: sessionSchema.nullish().parse(data.session), messages, outgoing, drafts: pending.parse(data.drafts ?? []).filter(d => !records.some(r => r.id === d.id)) };
}

export function describe(value: Entry) {
  if (value.kind === "transaction")
    return [value.description, money(value.currency, value.amount), value.account, value.date, value.category].join(" · ");
  return Object.values(value).filter(Boolean).join(" · ");
}

export function quickExpense(text: string, date = today()) {
  const normalized = text.trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15)).replace(/٫/g, ".")
    .replace(/(ليرة|ليرات)\s+سورية(?=\s|$)/g, "$1").replace(/دولار\s+[أا]مريكي(?=\s|$)/g, "دولار");
  const match = /^(\$)?(\d+(?:\.\d{1,2})?)\s+(?:(usd|dollars?|syp|دولار|ليرة|ليرات)\s+)?(?:for\s+)?([a-z\u0621-\u064a][a-z\u0621-\u064a '-]*?)(?:\s+(usd|dollars?|syp|دولار|ليرة|ليرات))?$/iu.exec(normalized);
  if (!match) return;
  if (/\b(maybe|perhaps|probably|possibly|might|could|would|guess|think|unsure|sure|roughly|about|around|approximately|or|if|did|was|remember|forgot|not|never)\b/i.test(normalized) ||
    /(^| )(يمكن|ممكن|تقريبا|حوالي|أظن|اظن|بظن|بتوقع|مو|مش|أو|او|لو|هل|نسيت)( |$)/.test(normalized)) return;
  const [, dollar, amount, prefix, description, suffix] = match;
  if (/\b(cash|balance|left|remaining|have|transfer|exchange|income|received|salary|refund|yesterday|tomorrow|to|from|old|usd|syp|dollars?|eur|euros?|gbp)\b/i.test(description)) return;
  if (/(تحويل|حولت|حوالة|صرف عملة|تبديل|بدلت|قبضت|استلمت|دخل|راتب|أمس|امس|مبارح|غدا|بكرا|قديم|دولار|ليرة|ليرات|يورو|دينار|ريال)/.test(description)) return;
  if (/(^| )(من|إلى|الى|إلي|بيع|حول|ربح|وصلني|سحب|إيداع|ايداع|جديدة)( |$)/.test(description)) return;
  if ((prefix && suffix) || (dollar && /^(syp|ليرة|ليرات)$/i.test(prefix || suffix || ""))) return;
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
  const message = messages.at(-1);
  if (!message || message.role !== "user" || message.photo || message.receipt) return;
  const prompt = message.content;
  const answer = localAnswer(prompt, records, message.date);
  if (answer) return { entries: [], content: answer, local: true };
  const recover = /(?:^|;\s*)(?:please )?(?:recover(?: missed entries)?|log (?:them|these|all)|(?:you should )?fix it)[.!]*$/i.test(prompt.trim());
  let lastReview = messages.length - 1;
  while (lastReview >= 0 && !messages[lastReview].reviewOutcome) lastReview--;
  const source = recover ? messages.slice(lastReview + 1, -1).filter(m => m.role === "user") : messages.slice(-1);
  if (source.some(m => m.photo || m.receipt)) return;
  const items = source.flatMap(m => {
    const parts = m.content.split(/\n|[,;،؛]\s+/).filter(s => s.trim());
    const parsed = parts.map(part => quickExpense(part, m.date));
    // A speculative list can contain individual lines that look like shorthand.
    if (recover && parsed.some(item => !item)) return [];
    return parsed.map(item => {
      if (!item || !recover || m.date) return item;
      // Older chat messages have no timestamp. Check previous days before proposing a repeat.
      const prior = records.find(r => r.entry.kind === "transaction" &&
        matchingEntry({ ...item, date: r.entry.date }, r.entry));
      return prior?.entry.kind === "transaction" ? prior.entry : item;
    });
  });
  if (!recover && items.some(item => !item)) return;
  const entries: Entry[] = [];
  const lines: string[] = [];
  const arabic = /[\u0600-\u06ff]/.test(prompt);
  for (const item of items) {
    if (!item) continue;
    const saved = records.find(r => matchingEntry(item, r.entry));
    const waiting = drafts.some(r => matchingEntry(item, r.entry)) || entries.some(e => matchingEntry(item, e));
    if (saved || waiting) {
      lines.push((saved ? (arabic ? "مسجل سابقاً: " : "Already recorded: ") : (arabic ? "قيد المراجعة: " : "In review: ")) + describe(item));
    } else entries.push(item);
  }
  if (!entries.length && !lines.length) return;
  if (entries.length) lines.push(arabic
    ? `مسودات مصاريف: ${entries.length}`
    : `${entries.length} expense ${entries.length === 1 ? "draft" : "drafts"}.`);
  return { entries, content: lines.join("\n") };
}
