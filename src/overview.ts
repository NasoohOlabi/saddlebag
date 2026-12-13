import { ArrowDownLeft, ArrowUpRight, ArrowRight, Pencil, Trash2, Search } from "lucide";
import { escape, money } from "./format.ts";
import type { Transaction, summarize } from "./ledger.ts";
import { icon } from "./navigation.ts";

export function balances(book: ReturnType<typeof summarize>["book"]) {
  const values = ["USD", "SYP"].map(currency => {
    const accounts = book.filter(item => item.currency === currency);
    const total = accounts.reduce((sum, item) => sum + item.amount, 0);
    return '<div><span>' + (currency === "USD" ? "US dollars" : "Syrian pounds · new") + '</span><strong>' +
      (accounts.some(item => item.includesEstimate) ? "≈ " : "") + (accounts.length ? money(currency, total) : "—") + '</strong></div>';
  });
  return '<section class="balances"><a href="/accounts">Ledger balances ' + icon(ArrowRight) +
    '</a><div>' + values.join("") + '</div></section>';
}

export function activity(records: {id: string; entry: Transaction}[], recent: boolean) {
  const rows = (recent ? records.slice(0, 5) : records).map(({ id, entry }) => {
    const positive = entry.amount > 0;
    const date = entry.date + (entry.dateBasis === "posted" ? " · Date unknown" : entry.dateBasis === "approximate" ? " · Approx." : "");
    const actions = recent ? "" : '<div class="tools"><button class="text" data-edit="' + id + '" aria-label="Edit transaction">' +
      icon(Pencil) + '</button><button class="text" data-delete="' + id + '" aria-label="Delete transaction">' + icon(Trash2) + '</button></div>';
    return '<li><i class="' + (positive ? "in" : "out") + '">' + icon(positive ? ArrowDownLeft : ArrowUpRight) +
      '</i><div><strong>' + escape(entry.description) + '</strong><small>' + escape(entry.account) + ' · ' + date +
      '</small></div><span>' + escape(entry.category) + '</span><b class="' + (positive ? "up" : "") + '">' +
      (entry.amountEstimated ? "≈ " : "") + (positive ? "+" : "") + money(entry.currency, entry.amount) + '</b>' + actions + '</li>';
  });
  const title = recent ? '<h2>Recent transactions</h2><a href="/transactions">View all ' + icon(ArrowRight) + '</a>' :
    '<label class="search">' + icon(Search) + '<input type="search" aria-label="Search transactions" placeholder="Search transactions"></label>' +
    '<a href="/api/export">Export data</a>';
  return '<section class="panel activity"><div class="section-head">' + title + '</div><ul>' + rows.join("") +
    '</ul><p class="muted" role="status"' + (rows.length ? ' hidden' : '') + '>' +
    (rows.length ? "No matching transactions." : "No transactions yet.") + '</p></section>';
}

export function bindSearch(page: HTMLElement) {
  const search = page.querySelector<HTMLInputElement>(".search input");
  if (!search) return;
  const rows = [...page.querySelectorAll("li")].map(row => ({ row, text: (row.textContent ?? "").toLowerCase() }));
  search.oninput = () => {
    const query = search.value.toLowerCase().trim();
    for (const { row, text } of rows) row.hidden = !text.includes(query);
    page.querySelector<HTMLElement>(".activity p")!.hidden = rows.some(({ row }) => !row.hidden);
  };
}
