import { A, useSearchParams } from "@solidjs/router";
import { createEffect, createMemo, createSignal, For, onMount, Show, type JSX } from "solid-js";
import { ArrowDownLeft, ArrowUpRight, ArrowRight, Pencil, Plus, Search, Trash2 } from "lucide";
import { ledger } from "./state.ts";
import { addDialog, auth, connections, dialog, goldPosition, removeEntry, security, settle, showArchives, today, transactionDialog } from "./client.ts";
import { showCashFlow } from "./cash-flow.ts";
import { escape, money } from "./format.ts";
import { icon } from "./navigation.ts";

export function Heading(props: {title: string; children?: JSX.Element}) {
  return <div class="intro"><h1>{props.title}</h1><div class="actions">{props.children}</div></div>;
}

export function Balances() {
  return <section class="balances">
    <A href="/accounts">Ledger balances <span innerHTML={icon(ArrowRight)} /></A>
    <div><For each={["USD", "SYP"]}>{currency => {
      const accounts = () => ledger()?.book.filter(item => item.currency === currency) ?? [];
      return <div><span>{currency === "USD" ? "US dollars" : "Syrian pounds · new"}</span>
        <strong>{accounts().some(item => item.includesEstimate) && "≈ "}
          {accounts().length ? money(currency, accounts().reduce((sum, item) => sum + item.amount, 0)) : "—"}</strong>
      </div>;
    }}</For></div>
  </section>;
}

const transactions = () => (ledger()?.entries ?? []).flatMap(({ id, entry }) =>
  entry.kind === "transaction" ? [{ id, entry }] : []).sort((a,b) => b.entry.date.localeCompare(a.entry.date));

const [search, setSearch] = createSignal("");
function Activity(props: {recent?: boolean}) {
  const [params, setParams] = useSearchParams<{account: string}>();
  const all = createMemo(transactions);
  const rows = createMemo(() => {
    if (props.recent) return all().slice(0, 5);
    const query = search().trim().toLowerCase();
    return all().filter(({entry: t}) => (!params.account || t.account === params.account) &&
      [t.description, t.account, t.category, t.date, t.amount, money(t.currency, t.amount), t.note].join(" ").toLowerCase().includes(query));
  });
  return <section class="panel activity">
    <div class="section-head">
      <Show when={props.recent} fallback={<>
        <label class="search"><span innerHTML={icon(Search)} /><input type="search" aria-label="Search transactions"
          placeholder="Search transactions" value={search()} onInput={e => setSearch(e.currentTarget.value)} /></label>
        <select aria-label="Filter by account" value={params.account || ""} onChange={e => setParams({account: e.currentTarget.value || undefined})}>
          <option value="">All accounts</option>
          <For each={[...new Set([...(params.account ? [params.account] : []), ...all().map(r => r.entry.account)])]}>{name => <option value={name} selected={params.account === name}>{name}</option>}</For>
        </select>
        <a href="/api/export">Export data</a>
      </>}>
        <h2>Recent transactions</h2><A href="/transactions">View all <span innerHTML={icon(ArrowRight)} /></A>
      </Show>
    </div>
    <ul><For each={rows()} fallback={<li class="muted">{all().length ? "No matching transactions." : "No transactions yet."}</li>}>{row => {
      const t = row.entry;
      const positive = t.amount > 0;
      return <li>
        <i class={positive ? "in" : "out"} innerHTML={icon(positive ? ArrowDownLeft : ArrowUpRight)} />
        <div><strong>{t.description}</strong><small>{t.account} · {t.date}{t.dateBasis === "posted" ? " · Date unknown" : t.dateBasis ? " · Approx." : ""}</small></div>
        <span>{t.category}</span><b classList={{up: positive}}>{t.amountEstimated && "≈ "}{positive && "+"}{money(t.currency, t.amount)}</b>
        <Show when={!props.recent}><div class="tools">
          <button class="text" aria-label="Edit transaction" onClick={() => transactionDialog(row)} innerHTML={icon(Pencil)} />
          <button class="text" aria-label="Delete transaction" onClick={() => removeEntry(row.id)} innerHTML={icon(Trash2)} />
        </div></Show>
      </li>;
    }}</For></ul>
  </section>;
}

function Pending() {
  return <For each={ledger()?.entries}>{({id, entry}) => entry.kind === "pendingIncome" && <section class="panel pending">
    <div class="section-head"><h2>{entry.description}</h2><strong>{money(entry.currency, entry.amount)}</strong></div>
    <p>{entry.note || "Enter the date received and the account."}</p>
    <button class="secondary section-sub" onClick={() => settle(id)}>Record payment</button>
  </section>}</For>;
}

function CashFlow() {
  let host!: HTMLElement;
  createEffect(() => {
    const section = document.createElement("section");
    section.id = "cash-flow";
    section.setAttribute("aria-labelledby","cash-flow-title");
    showCashFlow(section, transactions().map(r => r.entry), today().slice(0, 7));
    host.replaceChildren(section);
  });
  return <section class="panel" ref={host} />;
}

function ActivityPage(props: {recent?: boolean}) {
  return <main class="wrap"><Heading title={props.recent ? "Overview" : "Transactions"}>
    <button onClick={() => transactionDialog()}><span innerHTML={icon(Plus)} />Add transaction</button>
  </Heading>
    <Show when={ledger()} fallback={<p role="status">Loading ledger…</p>}>
      <Show when={props.recent}><Balances /></Show>
      <Pending />
      <Show when={props.recent}><CashFlow /></Show>
      <Activity recent={props.recent} />
    </Show>
  </main>;
}
export const Overview = () => <ActivityPage recent />;
export const Transactions = () => <ActivityPage />;

export function Gold() {
  return <main class="wrap"><Heading title="Gold">
    <button class="secondary" onClick={() => addDialog("quote")}>Add quote</button>
    <button onClick={() => addDialog("gold")}>Add gold</button>
  </Heading><section class="panel">
    <Show when={ledger()} fallback="Loading gold…">
      <For each={ledger()?.gold} fallback={<p class="muted">Add a gold purchase to track its resale value.</p>}>
        {lot => <div innerHTML={goldPosition(lot)} onClick={e => {
          if ((e.target as Element).closest("[data-delete]")) removeEntry(lot.id);
        }} />}
      </For>
    </Show>
  </section></main>;
}

export function Imports() {
  let content!: HTMLElement;
  onMount(() => void showArchives(content));
  return <main class="wrap"><Heading title="Imported sheets" /><section class="panel" ref={content}>Opening sheets…</section></main>;
}

export function Settings(props: {user: {email: string; twoFactorEnabled?: boolean | null}}) {
  async function logout() {
    const { error } = await auth.signOut();
    if (error) dialog("Couldn’t sign out", "<p>Try again.</p>");
    else location.replace("/sign-in");
  }
  return <main class="wrap"><Heading title="Settings" /><section class="panel preferences">
    <div><div><h2>Connections</h2><p>Telegram and MCP clients</p></div><button class="secondary" onClick={() => void connections().catch(e => dialog("Connections", "<p>" + escape(e.message) + "</p>"))}>Manage</button></div>
    <div><div><h2>Security</h2><p>Two-factor authentication</p></div><button class="secondary" onClick={() => security(Boolean(props.user.twoFactorEnabled))}>Manage</button></div>
    <div><div><h2>Ledger data</h2><p>Download a JSON backup</p></div><a class="button secondary" href="/api/export">Export</a></div>
    <div><strong>{props.user.email}</strong><button class="secondary" onClick={logout}>Sign out</button></div>
  </section></main>;
}
