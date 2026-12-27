import { useState } from "react";
import { Text, View } from "react-native";
import type { EditRequest } from "./editor.tsx";
import { money } from "./format.ts";
import { currency, type EntryRecord } from "./ledger.ts";
import type { Summary } from "./overview.tsx";
import { Button, color, Field, Section, ui } from "./ui.tsx";

type OpenEditor = (request: EditRequest) => void;

function Converter({ entries, onEdit }: { entries: EntryRecord[]; onEdit: OpenEditor }) {
  const [usd, setUsd] = useState(true);
  const [input, setInput] = useState("1");
  const latest = entries.flatMap(row => row.entry.kind === "exchangeQuote" ? [{ ...row, entry: row.entry }] : [])
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date))[0];
  const amount = input.trim() ? Number(input.trim().replace(",", ".")) : NaN;
  const converted = latest && amount >= 0 && amount <= 1e12 ? (usd ? amount * latest.entry.buy : amount / latest.entry.sell) : NaN;
  return <Section title="USD / SYP converter">
    {latest ? <>
      <Field label={`You give (${usd ? "USD" : "new SYP"})`} keyboardType="decimal-pad" value={input} onChangeText={setInput} />
      <View style={ui.between}>
        <View style={ui.fill}><Text style={ui.muted}>Estimated return</Text>
          <Text style={ui.amount}>{Number.isFinite(converted) ? money(usd ? "SYP" : "USD", converted) : "—"}</Text></View>
        <Button label="Swap currencies" variant="secondary" onPress={() => setUsd(!usd)} />
      </View>
      <Text style={ui.muted}>Quote from {latest.entry.date}{"\n"}Sell 1 USD · {money("SYP", latest.entry.buy)}{"\n"}Buy 1 USD · {money("SYP", latest.entry.sell)}</Text>
    </> : <Text style={ui.muted}>Enter buy and sell rates for new Syrian pounds to use the converter offline.</Text>}
    <View style={ui.wrap}>
      <Button label="Add exchange quote" variant="secondary" onPress={() => onEdit({ kind: "exchangeQuote" })} />
      {latest && <Button label="Edit latest quote" variant="secondary" onPress={() => onEdit({ kind: "exchangeQuote", record: latest })} />}
    </View>
  </Section>;
}

export function Accounts({ summary, entries, onEdit, viewAccount }: {
  summary: Summary; entries: EntryRecord[]; onEdit: OpenEditor; viewAccount: (name: string) => void;
}) {
  const names = { USD: "US dollars", SYP: "Syrian pounds", SYP_OLD: "Old Syrian pounds" };
  const groups = currency.options.map(denomination => {
    const book = summary.book.filter(row => row.currency === denomination);
    const totals = new Map(book.map(row => [row.account, row]));
    const counts = new Map(summary.balances.filter(row => row.currency === denomination).map(row => [row.account, row]));
    const accounts = [...new Set([...totals.keys(), ...counts.keys()])].sort();
    return { denomination, book, totals, counts, accounts };
  }).filter(group => group.accounts.length);
  return <>
    {!groups.length && <Section title="Ledger and counts"><Text style={ui.muted}>Add a transaction or record your first cash count.</Text></Section>}
    {groups.map(({ denomination, book, totals, accounts, counts }) => <Section key={denomination} title={names[denomination]}>
      {book.length > 0 && <Text style={[ui.amount, { color: color.green }]}>{book.some(row => row.includesEstimate) ? "≈ " : ""}
        {money(denomination, book.reduce((sum, row) => sum + row.amount, 0))}</Text>}
      {accounts.map(account => {
        const total = totals.get(account);
        const count = counts.get(account);
        return <View key={account} style={[ui.stack, { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 12 }]}>
          <Text style={ui.title}>{account}</Text>
          <View style={ui.between}><Text style={ui.muted}>Ledger balance</Text><Text style={ui.amount}>
            {total ? (total.includesEstimate ? "≈ " : "") + money(denomination, total.amount) : "—"}
          </Text></View>
          <View style={ui.between}><Text style={ui.muted}>{count ? `Count · ${count.date}` : "Last count"}</Text>
            <Text style={ui.body}>{count ? money(denomination, count.amount) : "—"}</Text></View>
          <View style={ui.wrap}>
            <Button label="Transactions" variant="secondary" onPress={() => viewAccount(account)} />
            <Button label="Count cash" variant="secondary" onPress={() => onEdit({ kind: "balance", account, denomination })} />
          </View>
        </View>;
      })}
    </Section>)}
    <Converter entries={entries} onEdit={onEdit} />
  </>;
}

export function Gold({ summary, entries, onEdit }: { summary: Summary; entries: EntryRecord[]; onEdit: OpenEditor }) {
  const quotes = entries.flatMap(row => row.entry.kind === "quote" ? [{ ...row, entry: row.entry }] : [])
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date));
  const values = summary.gold.flatMap(row => row.valueUsd === null ? [] : [row.valueUsd]);
  return <>
    <Section title="Gold lots">
      {values.length > 0 && <View style={ui.between}>
        <Text style={ui.muted}>{values.length < summary.gold.length ? "Estimated value of priced lots" : "Estimated resale value"}</Text>
        <Text style={ui.amount}>{money("USD", values.reduce((a, b) => a + b, 0))}</Text>
      </View>}
      {!summary.gold.length && <Text style={ui.muted}>Add a gold lot and a quote to track resale value.</Text>}
      {summary.gold.map(({ id, lot, quote, valueUsd, changeUsd }) => <View key={id}
        style={[ui.stack, { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 12 }]}>
        <View style={ui.between}><Text style={[ui.label, ui.fill]}>{lot.description}</Text>
          <Text style={ui.amount}>{lot.grams} g · {lot.karat}</Text></View>
        <Text style={ui.muted}>Purchased {lot.purchasedOn ?? "on an unknown date"} · {lot.costUsd === null ? "Cost unknown" :
          (lot.approximate ? "≈ " : "") + money("USD", lot.costUsd)}</Text>
        <View style={ui.between}><Text style={ui.muted}>{quote ? `Estimate at ${quote.date}` : "No quote for this karat"}</Text>
          <Text style={ui.amount}>{valueUsd === null ? "—" : money("USD", valueUsd)}</Text></View>
        {changeUsd !== null && <Text style={{ color: changeUsd < 0 ? color.red : color.green }}>{changeUsd >= 0 ? "Gain" : "Loss"} {money("USD", Math.abs(changeUsd))}</Text>}
        {lot.note && <Text style={ui.muted}>{lot.note}</Text>}
        <View style={ui.wrap}><Button label="Edit lot" variant="secondary" onPress={() => onEdit({ kind: "gold", record: { id, entry: lot } })} /></View>
      </View>)}
    </Section>
    <Section title="Price quotes">
      <Button label="Add gold quote" variant="secondary" onPress={() => onEdit({ kind: "quote" })} />
      {!quotes.length && <Text style={ui.muted}>Use the latest USD price per gram for each karat you hold.</Text>}
      {quotes.map(record => <View key={record.id} style={ui.between}>
        <View style={ui.fill}><Text style={ui.label}>{record.entry.karat} · {money("USD", record.entry.usdPerGram)} / g</Text>
          <Text style={ui.muted}>{record.entry.date}</Text></View>
        <Button label="Edit quote" variant="secondary" onPress={() => onEdit({ kind: "quote", record })} />
      </View>)}
    </Section>
  </>;
}
