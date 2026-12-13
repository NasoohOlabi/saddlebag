import { createAuthClient } from "better-auth/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { showAgent } from "./agent-client.ts";
import { showCashFlow } from "./cash-flow.ts";
import { escape, money } from "./format.ts";
import type { Archive, EntryRecord, GoldPosition, Transaction, summarize } from "./ledger.ts";
import type { ExchangeRate } from "./exchange-rate.ts";
import "./ui.css";

const mount = document.querySelector<HTMLElement>("#app");
if (!mount) throw new Error("Missing application root");
const root = mount;
const auth = createAuthClient({ plugins: [oauthProviderClient(), twoFactorClient()] });
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Damascus", dateStyle: "short" }).format(new Date());
const brand = '<a class="brand" href="/" aria-label="خرج home"><img src="/mark.svg" alt=""><span lang="ar">خرج</span></a>';
const currencyOptions = '<option value="USD">USD</option><option value="SYP">SYP (new)</option>';
const karatOptions = '<option>21K</option><option>24K</option><option>22K</option><option>18K</option>';
const accountField = '<label>Account<input name="account" list="accounts" maxlength="180" required></label>';
const accountList = '<datalist id="accounts"><option>Cash USD</option><option>ShamCash</option><option>Cash SYP</option></datalist>';
const dateField = (label: string, required = true, value = today()) =>
  '<label>' + label + '<input type="date" name="date" value="' + value + '"' + (required ? " required" : "") + '></label>';
const amountField = (label: string, required = true, value: number | "" = "") =>
  '<label>' + label + '<input type="number" step="any" name="amount" inputmode="decimal" max="1000000000000" value="' +
  value + '"' + (required ? " required" : "") + "></label>";
const formValue = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

function api<T = unknown>(url: string, method?: string, data?: unknown): Promise<T>;
async function api(url: string, method = "GET", data?: unknown): Promise<unknown> {
  const result = await fetch(url, {
    method,
    cache: "no-store",
    headers: data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!result.ok) {
    const body: unknown = await result.json().catch(() => null);
    throw new Error(body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "Couldn’t complete that request.");
  }
  return result.status === 204 ? undefined : result.json();
}

function feedback(message: string, container: ParentNode = root) {
  const status = container.querySelector(".feedback");
  if (status) status.textContent = message;
}

function bindForm(container: ParentNode, onSubmit: (data: FormData) => Promise<void>) {
  const form = container.querySelector("form");
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('[type="submit"]');
    const data = new FormData(form);
    if (submit) submit.disabled = true;
    feedback("", container);
    try { await onSubmit(data); }
    catch (error) { feedback(error instanceof Error ? error.message : "Try again.", container); }
    finally { if (submit) submit.disabled = false; }
  });
}

function accessPanel(title: string, fields: string, button: string, actions = "") {
  root.innerHTML = '<header class="bar"><div class="bar-inner">' + brand + '</div></header>' +
    '<main class="login"><div class="welcome"><img src="/mark.svg" alt=""><h1 lang="ar">خرج</h1><p>Your cash, spending and gold in one personal ledger.</p></div>' +
    '<section class="panel"><h2>' + title + '</h2><form>' + fields +
    '<div class="actions"><button type="submit">' + button + '</button>' + actions +
    '</div></form><p class="feedback" role="status"></p></section></main>';
}

function passwordField(label = "Password", complete = "current-password") {
  const min = complete === "new-password" ? ' minlength="14"' : "";
  return '<label>' + label + '<input name="password" type="password" autocomplete="' + complete + '" maxlength="128"' + min + " required></label>";
}

function afterAuth(data: unknown) {
  if (data && typeof data === "object" && "twoFactorRedirect" in data && data.twoFactorRedirect) {
    showCode();
  } else if (data && typeof data === "object" && "url" in data && typeof data.url === "string" && "redirect" in data && data.redirect) {
    location.assign(data.url);
  } else {
    location.assign(location.pathname === "/agent" ? "/agent" : "/");
  }
}

function showCode(recovery = false) {
  const field = recovery
    ? '<label>Recovery code<input name="code" autocomplete="one-time-code" required></label>'
    : '<label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>';
  accessPanel("Two-step verification", field, "Verify",
    '<button class="secondary" type="button" id="switch">' + (recovery ? "Use authenticator" : "Use a recovery code") + '</button>');
  root.querySelector("#switch")?.addEventListener("click", () => showCode(!recovery));
  bindForm(root, async form => {
    const code = formValue(form, "code");
    const { data, error } = recovery
      ? await auth.twoFactor.verifyBackupCode({ code })
      : await auth.twoFactor.verifyTotp({ code });
    if (error) throw new Error(error.message || "That code didn’t work.");
    afterAuth(data);
  });
}

function login(signUp = false, setupEmail = "", passwordSet = false) {
  accessPanel(signUp ? "Create an account" : "Sign in",
    (passwordSet ? '<p role="status">Password set. Sign in with the password you just chose.</p>' : "") +
    (signUp ? '<label>Name<input name="name" maxlength="120" autocomplete="name" required></label>' : "") +
    '<label>Email<input name="email" type="email" autocomplete="username" value="' + escape(setupEmail) + '" required></label>' +
    passwordField(signUp ? "Password (14 characters or more)" : "Password", signUp ? "new-password" : "current-password"),
    signUp ? "Create account" : "Sign in",
    '<button class="secondary" type="button" id="switch">' + (signUp ? "Sign in" : "Create account") + "</button>",
  );
  root.querySelector("#switch")?.addEventListener("click", () => login(!signUp));
  bindForm(root, async form => {
    const email = formValue(form, "email");
    const password = String(form.get("password") ?? "");
    const result = signUp ? await auth.signUp.email({ email, password, name: formValue(form, "name") })
      : await auth.signIn.email({ email, password });
    if (result.error) throw new Error(result.error.message || "Check your details.");
    afterAuth(result.data);
  });
}

function activation() {
  const fragment = location.hash.slice(1);
  const invite = new URLSearchParams(fragment);
  const token = invite.get("token") ?? fragment;
  const email = invite.get("email") ?? "";
  if (!/^[\w-]{12,200}$/.test(token)) {
    accessPanel("Open your setup link", "", "Go to sign in");
    bindForm(root, async () => { location.assign("/"); });
    return;
  }
  accessPanel("Set your password", passwordField("New password (14 characters or more)", "new-password"), "Set password");
  bindForm(root, async form => {
    const { error } = await auth.resetPassword({ token, newPassword: String(form.get("password") ?? "") });
    if (error) {
      if (error.code === "INVALID_TOKEN") throw new Error("This setup link has been used or has expired. If you already set your password, sign in.");
      throw new Error(error.message || "Couldn’t set your password. Try again.");
    }
    history.replaceState(null, "", "/sign-in");
    login(false, email, true);
  });
}

async function consent() {
  const query = location.search.slice(1);
  const client = await api<{ name: string; history: boolean }>("/api/connections/consent-preview", "POST", { query });
  accessPanel("Connect an MCP client",
    '<p><strong>' + escape(client.name) + '</strong> requests permission to read your balances, transactions and gold positions.' +
    (client.history ? " It also requests access to your full ledger history and imported sheets." : "") + "</p>",
    "Allow read access", '<button id="deny" class="secondary" type="button">Deny</button>');
  const decide = async (accept: boolean) => {
    const { data, error } = await auth.oauth2.consent({ accept });
    if (error) throw new Error(error.message || "Restart the connection from your MCP client.");
    afterAuth(data);
  };
  bindForm(root, async () => decide(true));
  root.querySelector("#deny")?.addEventListener("click", () => void decide(false).catch(error => feedback(error.message)));
}

type Dashboard = { entries: EntryRecord[] } & ReturnType<typeof summarize>;
type EntryKind = "transaction" | "balance" | "gold" | "quote";

function accountTable({ balances, book }: Dashboard) {
  const key = ({ account, currency }: { account: string; currency: string }) => JSON.stringify([account, currency]);
  const counts = new Map(balances.map(balance => [key(balance), balance]));
  const totals = new Map(book.map(balance => [key(balance), balance]));
  const accounts = new Map([...balances, ...book].map(balance => [key(balance), balance.account]));
  if (!accounts.size) return '<p class="muted">Add a transaction or record a cash count.</p>';

  const rows = [...accounts].map(([id, account]) => {
    const total = totals.get(id);
    const count = counts.get(id);
    const ledgerAmount = total ? '<strong>' + (total.includesEstimate ? '<abbr title="Includes estimated amounts">≈</abbr> ' : '') +
      money(total.currency, total.amount) + '</strong>' : '—';
    const countedAmount = count ? money(count.currency, count.amount) + '<br><small><time datetime="' + count.date + '">' +
      count.date + '</time></small>' : '—';
    return '<tr><th scope="row">' + escape(account) + '</th><td class="num">' + ledgerAmount +
      '</td><td class="num">' + countedAmount + '</td></tr>';
  }).join("");
  return '<div class="scroll"><table class="cash-balances"><thead><tr><th scope="col">Account</th>' +
    '<th scope="col" class="num">Ledger balance</th><th scope="col" class="num">Last count</th></tr></thead><tbody>' +
    rows + '</tbody></table></div>';
}

function dialog(title: string, contents: string, button = "") {
  root.querySelector("dialog")?.remove();
  const box = document.createElement("dialog");
  box.innerHTML = '<div class="section-head"><h2>' + title + '</h2><button class="secondary" type="button" data-close>Close</button></div>' +
    (button ? '<form>' + contents + '<div class="actions"><button type="submit">' + button + '</button></div></form>' : contents) +
    '<p class="feedback" role="status"></p>';
  root.append(box);
  box.querySelector("[data-close]")?.addEventListener("click", () => box.close());
  box.addEventListener("close", () => box.remove());
  box.showModal();
  return box;
}

function goldPosition({ id, lot, quote, valueUsd, changeUsd }: GoldPosition) {
  const cost = lot.costUsd === null ? "Unknown" : (lot.approximate ? "≈ " : "") + money("USD", lot.costUsd);
  const acquired = lot.purchasedOn ? 'Bought ' + lot.purchasedOn : 'Purchase date unknown · recorded ' + lot.recordedOn;
  const value = valueUsd === null ? "No quote" : money("USD", valueUsd);
  const change = changeUsd === null ? "—" : (changeUsd > 0 ? "+" : "") + money("USD", changeUsd);
  const quoteLink = quote?.source ? '<a href="' + escape(quote.source) + '" target="_blank" rel="noopener noreferrer">Source</a>' : "";
  const costBars = lot.costUsd === null || valueUsd === null ? "" :
    '<div class="gold-bars"><meter aria-label="Purchase cost" min="0" max="' + Math.max(lot.costUsd, valueUsd) + '" value="' +
    lot.costUsd + '"></meter><meter aria-label="Estimated resale" min="0" max="' + Math.max(lot.costUsd, valueUsd) + '" value="' +
    valueUsd + '"></meter></div>';
  return '<article class="lot"><div class="section-head"><h3>' + escape(lot.description) + '</h3><button class="text" data-delete="' + id + '" aria-label="Delete gold lot">Delete</button></div>' +
    '<p class="muted">' + escape(lot.grams + " g · " + lot.karat + " · " + acquired) + '</p>' +
    '<div class="lot-numbers"><div><small>Cost</small><strong>' + cost + '</strong></div><div><small>Est. resale</small><strong>' + value +
    '</strong></div><div><small>Gain/loss</small><strong class="' + (changeUsd !== null && changeUsd < 0 ? "down" : "up") + '">' + change + '</strong></div></div>' +
    costBars + (quote ? '<small>' + money("USD", quote.usdPerGram) + '/g · ' + quote.date + ' · ' + quoteLink + '</small>' : "") +
    (lot.note ? '<p class="muted">' + escape(lot.note) + '</p>' : "") + '</article>';
}

async function showExchangeRate(section: HTMLElement) {
  try {
    const { source, quote, stale } = await api<ExchangeRate>("/api/exchange-rate");
    if (!quote) {
      section.textContent = "The SP Today rate is unavailable.";
      return;
    }

    const checked = new Intl.DateTimeFormat("en", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Damascus",
    }).format(new Date(quote.fetchedAt));
    section.innerHTML = '<div class="exchange-quotes"><span>Sell 1 USD <strong>' + money("SYP", quote.buySypPerUsd) +
      '</strong></span><span>Buy 1 USD <strong>' + money("SYP", quote.sellSypPerUsd) + '</strong></span></div>' +
      '<p class="muted"><a href="' + escape(source) + '" target="_blank" rel="noopener noreferrer">SP Today</a> · General market · New SYP · ' +
      (stale ? "Saved quote checked " : "Checked ") + escape(checked) + ' Damascus time</p>' +
      '<details class="section-sub"><summary>Convert an amount</summary><div class="pair section-sub">' +
      '<label>Direction<select><option value="sell">Sell USD for SYP</option><option value="buy">Buy USD with SYP</option></select></label>' +
      '<label>Amount to exchange<input type="number" step="any" min="0" max="1000000000000" inputmode="decimal"></label></div>' +
      '<p class="section-sub"><output aria-live="polite"></output></p></details>';

    const direction = section.querySelector("select");
    const input = section.querySelector("input");
    const result = section.querySelector("output");
    if (!direction || !input || !result) return;
    const convert = () => {
      if (!input.value || !input.validity.valid) {
        result.value = "";
      } else if (direction.value === "sell") {
        result.value = "Estimated " + money("SYP", input.valueAsNumber * quote.buySypPerUsd);
      } else {
        result.value = "Estimated " + money("USD", input.valueAsNumber / quote.sellSypPerUsd);
      }
    };
    input.addEventListener("input", convert);
    direction.addEventListener("change", convert);
  } catch {
    section.textContent = "The SP Today rate is unavailable.";
  }
}

async function render() {
  const session = await auth.getSession();
  if (!session.data) { login(); return; }
  if (location.pathname === "/consent") { await consent(); return; }
  if (location.pathname === "/agent") { await showAgent(root, brand, api, dialog, bindForm); return; }
  const data = await api<Dashboard>("/api/dashboard");
  const transactions = data.entries.flatMap(({ id, entry }) => entry.kind === "transaction" ? [{ id, entry }] : [])
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date));
  const pending = data.entries.flatMap(({ id, entry }) => entry.kind === "pendingIncome" ? [{ id, entry }] : []);
  const inbox = pending.map(({ id, entry }) =>
    '<section class="panel pending"><div class="section-head"><h2>' + escape(entry.description) + '</h2><strong>' + money(entry.currency, entry.amount) +
    '</strong></div><p>' + escape(entry.note || "Enter the date received and the account.") +
    '</p><div class="actions section-sub"><button class="secondary" data-settle="' + id + '">Record payment</button></div></section>').join("");
  const rows = transactions.map(({ id, entry }) => {
    const dateLabel = entry.dateBasis === "posted" ? "<br><small>Date unknown</small>" :
      entry.dateBasis === "approximate" ? "<br><small>Approx. date</small>" : "";
    const amountLabel = entry.amountEstimated ? '<abbr title="Estimated amount">≈</abbr> ' : "";
    return '<tr><td>' + entry.date + dateLabel + '</td><td>' + escape(entry.description) + '</td><td>' + escape(entry.account) +
      '</td><td class="num">' + amountLabel + money(entry.currency, entry.amount) +
      '</td><td><button class="text" data-edit="' + id + '" aria-label="Edit transaction">Edit</button>' +
      '<button class="text" data-delete="' + id + '" aria-label="Delete transaction">Delete</button></td></tr>';
  }).join("");

  root.innerHTML = '<header class="bar"><div class="bar-inner">' + brand + '<nav aria-label="Account">' +
    '<a class="button secondary" href="/agent">Agent</a><button class="secondary" data-connections>Connections</button><button class="secondary" data-security>Security</button><button class="secondary" data-logout>Sign out</button>' +
    '</nav></div></header><main class="wrap"><div class="intro"><div><h1>Your ledger</h1><p>Cash, spending and gold.</p></div><button data-add="transaction">Add transaction</button></div>' +
    accountList + inbox + '<div class="pockets"><section class="pocket"><div class="section-head"><h2>Cash and accounts</h2>' +
    '<button class="secondary" data-add="balance">Count cash</button></div>' +
    accountTable(data) +
    '</section><section class="pocket gold"><div class="section-head"><h2>Gold</h2><div class="actions"><button class="secondary" data-add="quote">Add quote</button><button class="secondary" data-add="gold">Add gold</button></div></div>' +
    (data.gold.map(goldPosition).join("") || '<p class="muted">Add a gold purchase to track its resale value.</p>') +
    '</section></div><section class="panel" id="cash-flow" aria-labelledby="cash-flow-title"></section>' +
    '<section class="panel"><div class="section-head"><h2>USD / SYP exchange</h2></div><div id="exchange-rate"><p class="muted">Checking the rate…</p></div></section>' +
    '<section class="panel"><div class="section-head"><h2>Transactions</h2><a href="/api/export">Export data</a></div>' +
    (rows ? '<div class="scroll"><table><thead><tr><th>Date</th><th>Description</th><th>Account</th><th class="num">Amount</th><th></th></tr></thead><tbody>' +
      rows + '</tbody></table></div>' : '<p class="muted">No transactions yet.</p>') +
    '</section><section class="panel"><details id="archives"><summary>Imported sheets</summary><div id="archive-content"></div></details></section></main>';

  root.querySelectorAll<HTMLButtonElement>("[data-add]").forEach(button => button.addEventListener("click", () => {
    const kind = button.dataset.add;
    if (kind === "transaction") transactionDialog();
    else if (kind === "balance" || kind === "gold" || kind === "quote") addDialog(kind);
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-edit]").forEach(button => button.addEventListener("click", () => {
    const record = transactions.find(row => row.id === button.dataset.edit);
    if (record) transactionDialog(record);
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-delete]").forEach(button => button.addEventListener("click", () => {
    const id = button.dataset.delete;
    if (!id) return;
    const box = dialog("Delete this entry?", "<p>This will remove it from your ledger.</p>", "Delete entry");
    bindForm(box, async () => { await api("/api/entries/" + id, "DELETE"); await render(); });
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-settle]").forEach(button => button.addEventListener("click", () => {
    const id = button.dataset.settle;
    if (!id) return;
    const box = dialog("Record payment", dateField("Date received", true, "") + accountField, "Record payment");
    bindForm(box, async form => {
      await api("/api/entries/" + id + "/settle", "POST", { date: formValue(form, "date"), account: formValue(form, "account") });
      await render();
    });
  }));
  root.querySelector("[data-logout]")?.addEventListener("click", async () => {
    const { error } = await auth.signOut();
    if (error) dialog("Couldn’t sign out", "<p>Try again.</p>");
    else location.assign("/sign-in");
  });
  root.querySelector("[data-connections]")?.addEventListener("click", () => void connections().catch(error => dialog("Connections", "<p>" + escape(error.message) + "</p>")));
  root.querySelector("[data-security]")?.addEventListener("click", () => security(Boolean(session.data?.user.twoFactorEnabled)));
  const details = root.querySelector<HTMLDetailsElement>("#archives");
  details?.addEventListener("toggle", () => {
    const content = root.querySelector<HTMLElement>("#archive-content");
    if (details.open && content && !content.childElementCount) void showArchives(content);
  });
  const cashFlow = root.querySelector<HTMLElement>("#cash-flow");
  if (cashFlow) showCashFlow(cashFlow, transactions.map(({ entry }) => entry), today().slice(0, 7));
  const rates = root.querySelector<HTMLElement>("#exchange-rate");
  if (rates) void showExchangeRate(rates);
}

function transactionDialog(record?: { id: string; entry: Transaction }) {
  const previous = record?.entry;
  const options = (values: [string, string][], selected: string) => values.map(([value, name]) =>
    '<option value="' + value + '"' + (value === selected ? " selected" : "") + '>' + name + '</option>').join("");
  const categories = ["Expense", "Income", "Transfer", "Adjustment", "Opening balance", "Other"];
  const currencies: [string, string][] = [["USD", "USD"], ["SYP", "SYP (new)"]];
  if (previous?.currency === "SYP_OLD") currencies.push(["SYP_OLD", "SYP (old)"]);
  const box = dialog(previous ? "Edit transaction" : "Add transaction",
    '<label>Description<input name="description" maxlength="180" required value="' + escape(previous?.description) + '"></label>' +
    '<div class="pair">' + dateField("Date", false, previous?.date ?? today()) + '<label>Date certainty<select name="dateBasis">' +
    options([["", "Exact date"], ["approximate", "Approximate date"], ["posted", "Unknown · use posting date"]], previous?.dateBasis ?? "") + '</select></label></div>' +
    '<div class="pair">' + amountField("Amount", true, previous?.amount) +
    '<label>Currency<select name="currency">' + options(currencies, previous?.currency ?? "USD") + '</select></label></div>' +
    '<label><span><input type="checkbox" name="amountEstimated"' + (previous?.amountEstimated ? " checked" : "") + '> Amount is estimated</span></label>' +
    '<div class="pair"><label>Type<select name="category">' + options(categories.map(name => [name, name]), previous?.category ?? "Expense") +
    '</select></label><label>Account<input name="account" list="accounts" maxlength="180" required value="' + escape(previous?.account) + '"></label></div>' +
    '<label>Note<input name="note" maxlength="2000" value="' + escape(previous?.note) + '"></label>',
    "Save",
  );
  const syncDateLabel = () => {
    const posted = box.querySelector<HTMLSelectElement>('[name="dateBasis"]')?.value === "posted";
    const dateInput = box.querySelector<HTMLInputElement>('[name="date"]');
    if (dateInput) {
      dateInput.required = !posted;
      const label = dateInput.parentElement?.firstChild;
      if (label) label.textContent = posted ? "Posting date" : "Date";
    }
  };
  box.querySelector('[name="dateBasis"]')?.addEventListener("change", syncDateLabel);
  syncDateLabel();
  bindForm(box, async form => {
    const value = (key: string) => formValue(form, key);
    const category = value("category");
    const inputAmount = Number(value("amount"));
    let amount = inputAmount;
    if (!previous || inputAmount !== previous.amount || category !== previous.category) {
      if (category === "Expense") amount = -Math.abs(amount);
      if (category === "Income") amount = Math.abs(amount);
    }
    const dateBasis = value("dateBasis") || undefined;
    const updated = {
      kind: "transaction", date: value("date") || (dateBasis === "posted" ? today() : ""), dateBasis,
      description: value("description"), amount, amountEstimated: form.has("amountEstimated") || undefined,
      currency: value("currency"), account: value("account"), category, note: value("note") || undefined,
    };
    if (record) await api("/api/entries/" + record.id, "PATCH", { previous, updated });
    else await api("/api/entries", "POST", updated);
    await render();
  });
}

function addDialog(kind: Exclude<EntryKind, "transaction">) {
  const titles = { balance: "Count cash", gold: "Add gold purchase", quote: "Add a dealer buyback quote" };
  const currencyField = '<label>Currency<select name="currency">' + currencyOptions + '</select></label>';
  const karatField = '<label>Karat<select name="karat">' + karatOptions + '</select></label>';
  const description = '<label>Description<input name="description" maxlength="180" required></label>';
  const note = '<label>Note<input name="note" maxlength="2000"></label>';
  const fields = {
    balance: accountField + '<div class="pair">' + amountField("Counted amount") + currencyField + '</div>' + dateField("Count date"),
    gold: description + '<div class="pair">' + karatField + '<label>Grams<input type="number" name="grams" step="any" min="0.001" required></label></div>' +
      '<div class="pair">' + dateField("Purchase date, if known", false, "") + amountField("Cost in USD, if known", false) + '</div>' +
      '<label><span><input type="checkbox" name="approximate"> Cost is approximate</span></label>' + note,
    quote: '<div class="pair">' + karatField + amountField("Dealer pays USD per gram") + '</div>' + dateField("Quote date") +
      '<label>Source URL, if available<input type="url" name="source"></label>',
  };
  const box = dialog(titles[kind], fields[kind], "Save");
  bindForm(box, async form => {
    const value = (key: string) => formValue(form, key);
    const amount = Number(value("amount"));
    const date = value("date");
    const base = { kind, date, amount, description: value("description"), account: value("account"), currency: value("currency") };
    const input = {
      balance: base,
      gold: { ...base, karat: value("karat"), grams: Number(value("grams")), purchasedOn: date || null, recordedOn: today(),
        costUsd: value("amount") ? amount : null, approximate: form.has("approximate"), note: value("note") || undefined },
      quote: { ...base, karat: value("karat"), usdPerGram: amount, source: value("source") || undefined },
    };
    await api("/api/entries", "POST", input[kind]);
    await render();
  });
}

async function showArchives(content: HTMLElement) {
  content.innerHTML = '<p class="muted">Loading imports…</p>';
  try {
    const sheets = await api<Archive[]>("/api/archive");
    content.innerHTML = sheets.map(sheet => '<details><summary>' + escape(sheet.workbook + " · " + sheet.tab) +
      '</summary><div class="scroll"><table aria-label="' + escape(sheet.tab) + '"><tbody>' +
      sheet.rows.map(row => '<tr>' + row.map(cell => '<td>' + escape(cell) + '</td>').join("") + '</tr>').join("") +
      '</tbody></table></div></details>').join("") || '<p class="muted">No sheets imported.</p>';
  } catch {
    content.innerHTML = '<p class="feedback">Couldn’t load imports.</p>';
  }
}

async function connections() {
  const state = await api<{ telegramEnabled: boolean; telegramLinked: boolean; mcpClients: { id: string; name: string }[] }>("/api/connections");
  const bot = state.telegramEnabled
    ? '<button data-telegram class="secondary">' + (state.telegramLinked ? "Unlink Telegram" : "Link Telegram") + '</button>'
    : '<p class="muted">Telegram is unavailable.</p>';
  const clients = state.mcpClients.map(client => '<div class="account"><span>' + escape(client.name) +
    '</span><button class="secondary" data-revoke="' + escape(client.id) + '">Disconnect</button></div>').join("");
  const box = dialog("Connections", '<section class="account"><div><h3>Telegram</h3></div><div>' + bot + '</div></section><div id="telegram-link"></div>' +
    '<section class="account"><div><h3>MCP</h3><small>Connect a client with OAuth to read your ledger.</small><code>' + escape(location.origin + "/mcp") +
    '</code></div></section>' + clients);
  box.querySelectorAll<HTMLButtonElement>("[data-revoke]").forEach(button => button.addEventListener("click", async () => {
    const id = button.dataset.revoke;
    if (!id) return;
    try {
      await api("/api/connections/mcp/" + encodeURIComponent(id), "DELETE");
      await connections();
    } catch (error) { feedback(error instanceof Error ? error.message : "Try again.", box); }
  }));
  box.querySelector("[data-telegram]")?.addEventListener("click", async () => {
    try {
      if (state.telegramLinked) {
        await api("/api/connections/telegram", "DELETE");
        await connections();
      } else {
        const { url } = await api<{ url: string }>("/api/connections/telegram", "POST");
        const link = document.createElement("a");
        link.href = url;
        link.textContent = "Open Telegram and tap Start";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        box.querySelector("#telegram-link")?.replaceChildren(link);
      }
    } catch (error) { feedback(error instanceof Error ? error.message : "Try again.", box); }
  });
}

function security(enabled: boolean) {
  const box = dialog("Account security", '<p>Authenticator protection is ' + (enabled ? "on" : "off") + '.</p>' +
    '<div class="actions section-sub"><button class="secondary" data-password>Change password</button>' +
    (!enabled ? '<button class="secondary" data-totp>Set up authenticator</button>' : "") + '</div>');
  box.querySelector("[data-password]")?.addEventListener("click", () => {
    const password = dialog("Change password", passwordField("Current password") +
      '<label>New password<input type="password" name="new" autocomplete="new-password" minlength="14" maxlength="128" required></label>', "Change password");
    bindForm(password, async form => {
      const { error } = await auth.changePassword({
        currentPassword: String(form.get("password") ?? ""), newPassword: String(form.get("new") ?? ""), revokeOtherSessions: true,
      });
      if (error) throw new Error(error.message || "Check your password.");
      password.close();
    });
  });
  box.querySelector("[data-totp]")?.addEventListener("click", () => {
    const setup = dialog("Set up authenticator", passwordField(), "Get setup key");
    bindForm(setup, async form => {
      const { data, error } = await auth.twoFactor.enable({ password: String(form.get("password") ?? "") });
      if (error || data?.method !== "totp") throw new Error(error?.message || "Check your password.");
      const secret = new URL(data.totpURI).searchParams.get("secret");
      const verify = dialog("Verify authenticator", '<p>Add this key to your authenticator app as a time-based code.</p><code>' + escape(secret) + '</code>' +
        '<label>Six-digit code<input name="code" inputmode="numeric" pattern="[0-9]{6}" required></label>', "Verify");
      bindForm(verify, async code => {
        const verified = await auth.twoFactor.verifyTotp({ code: formValue(code, "code") });
        if (verified.error) throw new Error(verified.error.message || "Check the code.");
        dialog("Save your recovery codes", "<p>Store these codes somewhere private.</p><pre>" + escape(data.backupCodes.join("\n")) + "</pre>");
      });
    });
  });
}

if (location.pathname === "/activate") activation();
else void render().catch(() => {
  root.innerHTML = '<main class="wrap"><h1>Couldn’t open your ledger</h1><p class="section-sub"><a href="/">Try again</a></p></main>';
});
if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
