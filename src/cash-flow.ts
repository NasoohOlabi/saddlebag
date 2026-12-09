import { escape, money } from "./format.ts";
import type { Transaction } from "./ledger.ts";

type Currency = Exclude<Transaction["currency"], "SYP_OLD">;
type Total = { amount: number; estimated: boolean };
type Month = { incoming: Total; outgoing: Total; accounts: Map<string, Total> };
type Selection = { currency: Currency; month: string };
let selection: Selection | undefined;

const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
const monthLabel = (month: string) => monthFormat.format(new Date(month + "-01T00:00:00Z"));
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

function emptyMonth(): Month {
  return { incoming: { amount: 0, estimated: false }, outgoing: { amount: 0, estimated: false }, accounts: new Map() };
}

function groupByMonth(transactions: Transaction[]) {
  const currencies: Record<Currency, Map<string, Month>> = { USD: new Map(), SYP: new Map() };
  for (const transaction of transactions) {
    if (transaction.category !== "Income" && transaction.category !== "Expense") continue;
    const months = currencies[transaction.currency === "USD" ? "USD" : "SYP"];
    const month = transaction.date.slice(0, 7);
    const amount = Math.abs(transaction.amount) / (transaction.currency === "SYP_OLD" ? 100 : 1);
    if (!amount) continue;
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

function amountLabel(currency: Currency, total: Total) {
  return (total.estimated ? '<abbr title="Includes estimated amounts">≈</abbr> ' : "") + money(currency, total.amount);
}

function bar(amount: number, max: number, outgoing = false) {
  return '<meter class="flow-bar' + (outgoing ? ' flow-outgoing' : '') + '" aria-hidden="true" max="' + max + '" value="' + amount + '"></meter>';
}

function charts(months: Map<string, Month>, { currency, month }: Selection) {
  const end = new Date(month + "-01T00:00:00Z");
  const history: { label: string; totals: Month }[] = [];
  for (let offset = 5; offset >= 0; offset--) {
    const date = new Date(end);
    date.setUTCMonth(end.getUTCMonth() - offset);
    if (date.getUTCFullYear() < 0) continue;
    const key = date.toISOString().slice(0, 7);
    history.push({ label: monthLabel(key), totals: months.get(key) ?? emptyMonth() });
  }
  const max = Math.max(...history.flatMap(({ totals }) => [totals.incoming.amount, totals.outgoing.amount]));
  const sypNote = currency === "SYP" ? " Old SYP is converted to new SYP at 100:1." : "";
  if (!max) return '<p class="muted">No income or expenses in ' + currency + ' for this period.</p>';

  const rows = history.map(({ label, totals: { incoming, outgoing } }) =>
    '<tr><th scope="row">' + label + '</th><td>' + amountLabel(currency, incoming) + bar(incoming.amount, max) +
    '</td><td>' + amountLabel(currency, outgoing) + bar(outgoing.amount, max, true) + '</td></tr>').join("");
  const selected = months.get(month);
  const accounts = selected ? [...selected.accounts].sort(([left, a], [right, b]) =>
    b.amount - a.amount || left.localeCompare(right)).map(([account, total]) =>
    '<li><div class="flow-account"><span>' + escape(account) + '</span><strong>' + amountLabel(currency, total) +
    '</strong></div>' + bar(total.amount, selected.outgoing.amount, true) +
    '<small>' + percent.format(total.amount / selected.outgoing.amount) + ' of money out</small></li>').join("") : "";

  return '<div class="flow-grid"><section><h3 id="monthly-flow-title">Monthly cash flow</h3>' +
    '<table class="flow-table" aria-labelledby="monthly-flow-title"><thead><tr><th scope="col">Month</th>' +
    '<th scope="col">Money in</th><th scope="col">Money out</th></tr></thead><tbody>' + rows + '</tbody></table></section>' +
    '<section><h3>Money out by account</h3><p class="muted flow-month">' + monthLabel(month) + '</p>' +
    (accounts ? '<ul class="flow-accounts">' + accounts + '</ul>' : '<p class="muted">No money out this month.</p>') +
    '</section></div><p class="muted flow-note">Uses income and expense entries and the dates shown in Transactions.' + sypNote + '</p>';
}

export function showCashFlow(section: HTMLElement, transactions: Transaction[], currentMonth: string) {
  const currencies = groupByMonth(transactions);
  const activeMonths = [...currencies.USD.keys(), ...currencies.SYP.keys()].sort().reverse();
  const latest = activeMonths[0];
  const title = '<h2 id="cash-flow-title">Cash flow</h2>';
  if (!latest) {
    section.innerHTML = '<div class="section-head">' + title + '</div><p class="muted">Add income or expenses to see your cash flow.</p>';
    return;
  }

  const initial = selection ?? { month: latest, currency: currencies.USD.has(latest) ? "USD" : "SYP" };
  const months = [...new Set([currentMonth, initial.month, ...activeMonths])].sort().reverse();
  const options = months.map(month => '<option value="' + month + '">' + monthLabel(month) + '</option>').join("");
  section.innerHTML = '<div class="section-head flow-head">' + title + '<div class="flow-filters">' +
    '<label>Currency<select name="flow-currency"><option value="USD">USD</option><option value="SYP">SYP (new)</option></select></label>' +
    '<label>Ending month<select name="flow-month">' + options + '</select></label></div></div><div class="flow-charts"></div>';

  const currencyInput = section.querySelector<HTMLSelectElement>('[name="flow-currency"]');
  const monthInput = section.querySelector<HTMLSelectElement>('[name="flow-month"]');
  const content = section.querySelector(".flow-charts");
  if (!currencyInput || !monthInput || !content) return;
  currencyInput.value = initial.currency;
  monthInput.value = initial.month;
  content.innerHTML = charts(currencies[initial.currency], initial);
  section.addEventListener("change", () => {
    const currency = currencyInput.value === "SYP" ? "SYP" : "USD";
    selection = { currency, month: monthInput.value };
    content.innerHTML = charts(currencies[currency], selection);
  });
}
