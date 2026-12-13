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

function bar(amount: number, max: number) {
  return '<meter class="flow-bar" aria-hidden="true" max="' + max + '" value="' + amount + '"></meter>';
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

  const selected = months.get(month);
  const columns = history.map(({ label, totals: { incoming, outgoing } }) => {
    const heightIn = 100 * incoming.amount / max;
    const heightOut = 100 * outgoing.amount / max;
    return '<div><svg viewBox="0 0 42 100" preserveAspectRatio="none">' +
      '<rect width="19" y="' + (100 - heightIn) + '" height="' + heightIn + '" rx="3" />' +
      '<rect x="23" width="19" y="' + (100 - heightOut) + '" height="' + heightOut + '" rx="3" /></svg>' +
      label.slice(0, 3) + '</div>';
  }).join("");
  const rows = history.map(({ label, totals: { incoming, outgoing } }) =>
    '<tr><th scope="row">' + label + '</th><td>' + amountLabel(currency, incoming) +
    '</td><td>' + amountLabel(currency, outgoing) + '</td></tr>').join("");
  const totals = selected ?? emptyMonth();
  const accounts = selected ? [...selected.accounts].sort(([left, a], [right, b]) =>
    b.amount - a.amount || left.localeCompare(right)).map(([account, total]) =>
    '<li><div class="flow-account"><span>' + escape(account) + '</span><strong>' + amountLabel(currency, total) +
    '</strong></div>' + bar(total.amount, selected.outgoing.amount) +
    '<small>' + percent.format(total.amount / selected.outgoing.amount) + ' of money out</small></li>').join("") : "";

  return '<div class="flow-grid"><section>' +
    '<div class="legend"><div>Money in<strong>' + amountLabel(currency, totals.incoming) + '</strong></div>' +
    '<div>Money out<strong>' + amountLabel(currency, totals.outgoing) + '</strong></div></div>' +
    '<div class="columns" aria-hidden="true">' + columns + '</div>' +
    '<details><summary id="monthly-flow-title">Monthly totals</summary>' +
    '<table class="flow-table" aria-labelledby="monthly-flow-title"><thead><tr><th scope="col">Month</th>' +
    '<th scope="col">Money in</th><th scope="col">Money out</th></tr></thead><tbody>' + rows + '</tbody></table></details></section>' +
    '<section><h3>Money out by account</h3><p class="muted flow-month">' + monthLabel(month) + '</p>' +
    (accounts ? '<ul class="flow-accounts">' + accounts + '</ul>' : '<p class="muted">No money out this month.</p>') +
    '</section></div><p class="muted flow-note">Includes income and expenses only.' + sypNote + '</p>';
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
    '<label><select aria-label="Currency" name="flow-currency"><option value="USD">USD</option><option value="SYP">SYP (new)</option></select></label>' +
    '<label><select aria-label="Ending month" name="flow-month">' + options + '</select></label></div></div><div class="flow-charts"></div>';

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
