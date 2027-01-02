import { groupCashFlow } from "./cash-flow.ts";
import { money, today } from "./format.ts";
import { summarize, type EntryRecord } from "./ledger.ts";

// Match only complete, unambiguous questions. A qualifier like an account,
// another date, or a request to change something belongs in the normal chat.
export function localAnswer(prompt: string, records: EntryRecord[], date = today()) {
  const question = prompt.trim().toLowerCase().replace(/\s+/g, " ").replace(/[?؟.]$/, "").trim();
  const arabic = /[\u0600-\u06ff]/.test(question);
  const label = (en: string, ar: string) => arabic ? ar : en;
  const thisMonth = /^(how much did i spend this month|(?:my )?spending this month|(?:كم|قديش) صرفت (?:هذا الشهر|هالشهر)|مصاريف(?:ي)? (?:هذا الشهر|هالشهر))$/.test(question);
  const lastMonth = /^(how much did i spend last month|(?:my )?spending last month|(?:كم|قديش) صرفت الشهر (?:الماضي|اللي فات))$/.test(question);
  if (thisMonth || lastMonth) {
    const start = new Date(date.slice(0, 7) + "-01T00:00:00Z");
    if (lastMonth) start.setUTCMonth(start.getUTCMonth() - 1);
    const month = start.toISOString().slice(0, 7);
    const flow = groupCashFlow(records.flatMap(({ entry }) =>
      entry.kind === "transaction" && entry.date.startsWith(month) ? [entry] : []));
    const amounts = (["SYP", "USD"] as const).flatMap(currency => {
      const total = flow[currency].get(month)?.outgoing;
      return total?.amount ? [(total.estimated ? "≈ " : "") + money(currency, total.amount)] : [];
    });
    return [
      label("Spending", "المصاريف") + " · " + month,
      amounts.map(amount => "**" + amount + "**").join(" + ") || label("No recorded expenses.", "لا توجد مصاريف مسجلة."),
      label("Excludes transfers and unsaved drafts.", "لا تشمل التحويلات والمسودات غير المحفوظة."),
    ].join("\n");
  }
  if (/^(show my (?:account )?balances|what are my (?:account )?balances|(?:اعرض |ورجيني )?(?:أ|ا)رصدة حساباتي|كم رصيدي)$/.test(question)) {
    const { book, balances } = summarize(records);
    const rows = book.map(r => r.account + " · " + (r.includesEstimate ? "≈ " : "") + "**" + money(r.currency, r.amount) + "**");
    const counts = balances.map(r => [r.account, money(r.currency, r.amount), r.date].join(" · "));
    const empty = label("None recorded.", "لا يوجد رصيد مسجل.");
    return [label("Ledger balances", "الأرصدة الدفترية"), rows.join("\n") || empty, "",
      label("Last cash counts", "آخر جرد نقدي"), counts.join("\n") || empty].join("\n");
  }
  if (/^(compare my gold value with its cost|how much is my gold worth|قارن قيمة الذهب (?:بثمنه|بتكلفته)|كم قيمة (?:ذهبي|الذهب عندي))$/.test(question)) {
    const { gold } = summarize(records);
    if (!gold.length) return label("No gold lots recorded.", "لا توجد مشتريات ذهب مسجلة.");
    return gold.map(({ lot, quote, valueUsd, changeUsd }) => [
      lot.description + " · " + lot.karat + " · " + lot.grams + " g",
      valueUsd === null || !quote ? label("No saved quote.", "لا يوجد سعر محفوظ.") :
        label("Estimate", "القيمة التقديرية") + " · " + quote.date + " · " + money("USD", valueUsd),
      lot.costUsd === null ? label("Cost unknown.", "التكلفة غير معروفة.") :
        label("Cost", "التكلفة") + " · " + (lot.approximate ? "≈ " : "") + money("USD", lot.costUsd),
      ...(changeUsd === null ? [] : [label("Estimated change", "الفرق التقديري") + " · " + money("USD", changeUsd)]),
    ].join("\n")).join("\n\n");
  }
}
