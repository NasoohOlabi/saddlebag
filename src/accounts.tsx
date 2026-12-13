import { A } from "@solidjs/router";
import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import { ArrowDownUp, ChevronRight, Plus, Wallet } from "lucide";
import { ledger } from "./state.ts";
import { addDialog, api } from "./client.ts";
import type { ExchangeRate } from "./exchange-rate.ts";
import { money } from "./format.ts";
import { icon } from "./navigation.ts";
import { Heading } from "./views.tsx";

function Exchange() {
  const [rates, { refetch }] = createResource(() => api<ExchangeRate>("/api/exchange-rate").catch(() => null));
  const [sell, change] = createSignal(true);
  const [amount, setAmount] = createSignal("1");
  return <section class="panel convert">
    <h2>Currency converter</h2>
    <Show when={rates()?.quote} fallback={rates.loading ? "Checking rates…" :
      <p>Rate unavailable. <button class="text" onClick={() => void refetch()}>Retry</button></p>}>{quote => {
      const rate = () => sell() ? quote().buySypPerUsd : quote().sellSypPerUsd;
      const result = () => sell() ? Number(amount()) * rate() : Number(amount()) / rate();
      return <>
        <label>You give<div class="field"><input type="number" step="any" min="0" max="1000000000000" inputmode="decimal"
          value={amount()} onInput={e => setAmount(e.currentTarget.value)} /><b>{sell() ? "USD" : "SYP"}</b></div></label>
        <div class="swap"><button class="secondary" aria-label="Swap currencies" title="Swap currencies"
          onClick={() => change(!sell())} innerHTML={icon(ArrowDownUp)} /></div>
        <div>Estimated return<output aria-live="polite">{amount() && Number(amount()) >= 0 && Number(amount()) <= 1e12 ?
          money(sell() ? "SYP" : "USD", result()) : "—"}</output></div>
        <dl><dt>Sell 1 USD</dt><dd>{money("SYP", quote().buySypPerUsd)}</dd>
          <dt>Buy 1 USD</dt><dd>{money("SYP", quote().sellSypPerUsd)}</dd></dl>
        <small><a target="_blank" rel="noopener noreferrer" href={rates()?.source}>SP Today ↗</a> · New SYP<br/>
          {rates()?.stale ? "Saved quote" : "Checked"} {new Intl.DateTimeFormat("en", {
            dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Damascus"
          }).format(new Date(quote().fetchedAt))} Damascus</small>
      </>;
    }}</Show>
  </section>;
}

export function Accounts() {
  const groups = createMemo(() => {
    const data = ledger();
    if (!data) return [];
    return ["USD", "SYP", "SYP_OLD"].map(currency => {
      const book = data.book.filter(b => b.currency === currency);
      const counts = data.balances.filter(b => b.currency === currency);
      const names = new Set([...book, ...counts].map(item => item.account));
      const rows = [...names].map(account => ({
        account, total: book.find(b => b.account === account), count: counts.find(b => b.account === account),
      }));
      return {currency, rows, estimated: book.some(b => b.includesEstimate),
        total: book.length ? money(currency, book.reduce((sum,b) => sum + b.amount, 0)) : "—"};
    }).filter(group => group.rows.length);
  });
  return <main class="wrap"><Heading title="Accounts">
    <button onClick={() => addDialog("balance")}><span innerHTML={icon(Plus)} />Count cash</button>
  </Heading>
    <div class="account-layout"><div class="account-groups">
      <Show when={ledger()} fallback={<p role="status">Loading accounts…</p>}>
        <For each={groups()} fallback={<section class="panel">Add a transaction or record your first cash count.</section>}>{group =>
          <section class="panel currency">
            <header><h2>{group.currency === "USD" ? "US dollars" : group.currency === "SYP" ? "Syrian pounds" : "Old Syrian pounds"}</h2>
              <strong>{group.estimated && "≈ "}{group.total}</strong></header>
            <For each={group.rows}>{row =>
              <div class="account-row">
                <A href={"/transactions?account=" + encodeURIComponent(row.account)}>
                  <i innerHTML={icon(Wallet)} /><b>{row.account}</b><span innerHTML={icon(ChevronRight)} />
                </A>
                <div class="book"><small>Ledger balance</small><strong>{row.total ?
                  (row.total.includesEstimate ? "≈ " : "") + money(group.currency, row.total.amount) : "—"}</strong></div>
                <div class="count"><small>{row.count ? "Count · " + row.count.date : "Last count"}</small>
                  {row.count ? money(group.currency, row.count.amount) : "No count"}</div>
                <Show when={group.currency !== "SYP_OLD"}>
                  <button class="secondary" aria-label={"Count " + row.account}
                    onClick={() => addDialog("balance", {account: row.account, currency: group.currency})}>Count</button>
                </Show>
              </div>
            }</For>
          </section>
        }</For>
        <p class="muted">Totals use ledger entries. Counts show what you recorded on each date. ≈ marks an estimate.</p>
      </Show>
    </div><Exchange /></div>
  </main>;
}
