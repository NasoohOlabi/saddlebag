import { lastPaymentDate } from "./payment-days.ts";
import Storage from "expo-sqlite/kv-store";
import { chatHistory, restoreChat } from "./chat-drafts.ts";
import { PaymentTimeline } from "./PaymentTimeline.tsx";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cashFlowHistory, groupCashFlow, type FlowCurrency, type FlowTotal } from "./cash-flow.ts";
import type { EditRequest } from "./editor.tsx";
import { money, today } from "./format.ts";
import { summarize, type EntryRecord, type Transaction } from "./ledger.ts";
import { Button, Choices, color, Section, ui } from "./ui.tsx";

export type TransactionRow = { id: string; entry: Transaction };
export type Summary = ReturnType<typeof summarize>;

export function TransactionItem({ row, onPress }: { row: TransactionRow; onPress: () => void }) {
  const { entry } = row;
  return <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) =>
    [styles.transaction, ui.divider, pressed && { backgroundColor: color.mint }]}>
    <View style={[styles.direction, entry.amount < 0 && styles.directionOut]}>
      <Text style={{ color: entry.amount > 0 ? color.green : color.red, fontSize: 19 }}>{entry.amount > 0 ? "↙" : "↗"}</Text>
    </View>
    <View style={ui.fill}>
      <Text style={ui.label}>{entry.description}</Text>
      <Text style={ui.muted}>{entry.account} · {entry.date}{entry.time ? " · " + entry.time : ""}</Text>
      <Text style={ui.muted}>{entry.category}{entry.dateBasis === "posted" ? " · Date unknown" : entry.dateBasis ? " · Approx. date" : ""}</Text>
    </View>
    <Text style={[ui.amount, styles.transactionAmount]}>{entry.amountEstimated ? "≈ " : ""}{entry.amount > 0 ? "+" : ""}{money(entry.currency, entry.amount)}</Text>
  </Pressable>;
}

export function Pending({ entries, onEdit }: { entries: EntryRecord[]; onEdit: (request: EditRequest) => void }) {
  const pending = entries.filter(row => row.entry.kind === "pendingIncome");
  if (!pending.length) return null;
  return <Section title="Expected income">{pending.map(row => {
    const { entry } = row;
    if (entry.kind !== "pendingIncome") return null;
    return <View key={row.id} style={ui.stack}>
      <View style={ui.between}><Text style={[ui.label, ui.fill]}>{entry.description}</Text><Text style={ui.amount}>{money(entry.currency, entry.amount)}</Text></View>
      <Text style={ui.muted}>{entry.period}{entry.note ? ` · ${entry.note}` : ""}</Text>
      <View style={ui.wrap}><Button label="Record payment" onPress={() => onEdit({ kind: "settle", record: row })} />
        <Button label="Edit expected income" variant="secondary" onPress={() => onEdit({ kind: "pendingIncome", record: row })} /></View>
    </View>;
  })}</Section>;
}

const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
const monthText = (key: string) => monthFormat.format(new Date(`${key}-01T00:00:00Z`));
const flowMoney = (currency: FlowCurrency, total: FlowTotal) => (total.estimated ? "≈ " : "") + money(currency, total.amount);

function CashFlow({ rows }: { rows: TransactionRow[] }) {
  const groups = useMemo(() => groupCashFlow(rows.map(row => row.entry)), [rows]);
  const active = [...new Set([...groups.USD.keys(), ...groups.SYP.keys()])].sort();
  const latest = active.at(-1);
  const months = [...new Set([...active, today().slice(0, 7)])].sort();
  const [selected, setSelected] = useState<string>();
  const [denomination, setDenomination] = useState<FlowCurrency>();
  const key = selected && months.includes(selected) ? selected : latest;
  if (!key) return <Section title="Cash flow"><Text style={ui.muted}>Add income or expenses to see your cash flow.</Text></Section>;
  const currency = denomination ?? (groups.USD.has(key) ? "USD" : "SYP");
  const index = months.indexOf(key);
  const history = cashFlowHistory(groups[currency], key);
  const current = history.at(-1)!.totals;
  const max = Math.max(1, ...history.flatMap(({ totals }) => [totals.incoming.amount, totals.outgoing.amount]));
  return <Section title="Cash flow">
    <Choices label="Currency" values={["USD", "SYP"]} value={currency} onChange={setDenomination} />
    <View style={ui.between}>
      <Button label="Earlier" variant="secondary" disabled={index === 0} onPress={() => setSelected(months[index - 1])} />
      <Text style={ui.label}>{monthText(key)}</Text>
      <Button label="Later" variant="secondary" disabled={index === months.length - 1} onPress={() => setSelected(months[index + 1])} />
    </View>
    <View style={ui.between}>
      <View style={ui.fill}><Text style={{ color: color.green }}>Money in</Text><Text style={ui.amount}>{flowMoney(currency, current.incoming)}</Text></View>
      <View style={ui.fill}><Text style={{ color: color.muted }}>Money out</Text><Text style={ui.amount}>{flowMoney(currency, current.outgoing)}</Text></View>
    </View>
    <View style={styles.chart}>{history.map(({ key, totals }) => <View key={key} style={styles.column} accessible
      accessibilityLabel={`${monthText(key)}, in ${flowMoney(currency, totals.incoming)}, out ${flowMoney(currency, totals.outgoing)}`}>
      <View style={styles.bars}>
        <View style={[styles.bar, { height: 67 * totals.incoming.amount / max, backgroundColor: color.green }]} />
        <View style={[styles.bar, { height: 67 * totals.outgoing.amount / max, backgroundColor: color.gold }]} />
      </View>
      <Text style={ui.muted}>{monthText(key).split(" ")[0]}</Text>
    </View>)}</View>
    <Text style={ui.label}>Money out by account</Text>
    {current.accounts.size ? [...current.accounts].sort((a, b) => b[1].amount - a[1].amount).map(([name, total]) =>
      <View key={name} style={ui.between}><Text style={[ui.body, ui.fill]}>{name}</Text><Text style={ui.amount}>{flowMoney(currency, total)}</Text></View>) :
      <Text style={ui.muted}>No money out this month.</Text>}
  </Section>;
}

function OverviewPayments({ entries, openDay }: { entries: EntryRecord[]; openDay: (day: string) => void }) {
  const date = today();
  const chat = useMemo(() => {
    try { return restoreChat(Storage.getItemSync(chatHistory), entries); }
    catch { return undefined; }
  }, [entries]);
  const anchor = chat?.session?.lastPayment ?? lastPaymentDate(entries, date);
  if (!anchor && !chat?.drafts.some(d => d.entry.kind === "transaction")) return null;
  return <PaymentTimeline records={entries} drafts={chat?.drafts ?? []} date={date} last={anchor}
    busy={!!chat?.outgoing} select={openDay} />;
}

export function Overview({ openDay, entries, summary, rows, onEdit, viewTransactions, viewAccounts }: {
  entries: EntryRecord[]; summary: Summary; rows: TransactionRow[]; onEdit: (request: EditRequest) => void;
  openDay?: (day: string) => void;
  viewTransactions: () => void; viewAccounts: () => void;
}) {
  return <>
    <Pressable accessibilityRole="button" accessibilityHint="Opens your accounts" onPress={viewAccounts} style={styles.balance}>
      <Text style={styles.balanceTitle}>Ledger balances</Text>
      {(["USD", "SYP"] as const).map(currency => {
        const accounts = summary.book.filter(account => account.currency === currency);
        return <View key={currency} style={[ui.between, styles.balanceLine]}>
          <Text style={styles.balanceLabel}>{currency === "USD" ? "US dollars" : "Syrian pounds"}</Text>
          <Text style={styles.balanceNumber}>{accounts.length ?
            (accounts.some(account => account.includesEstimate) ? "≈ " : "") + money(currency, accounts.reduce((sum, account) => sum + account.amount, 0)) : "—"}</Text>
        </View>;
      })}
    </Pressable>
    {openDay && <OverviewPayments entries={entries} openDay={openDay} />}
    <Pending entries={entries} onEdit={onEdit} />
    <CashFlow rows={rows} />
    <Section title="Recent transactions">
      {rows.slice(0, 5).map(row => <TransactionItem key={row.id} row={row} onPress={() => onEdit({ kind: "transaction", record: row })} />)}
      {!rows.length && <Text style={ui.muted}>Add your first transaction to start the ledger.</Text>}
      <Button label="View transactions" variant="secondary" onPress={viewTransactions} />
    </Section>
  </>;
}

const styles = StyleSheet.create({
  balance: { backgroundColor: color.dark, borderRadius: 19, paddingHorizontal: 17, paddingTop: 16, paddingBottom: 8 },
  balanceTitle: { color: color.white, fontSize: 19, fontWeight: "700", marginBottom: 8 },
  balanceLine: { borderTopWidth: 1, borderTopColor: color.balanceLine, paddingVertical: 13 },
  balanceLabel: { color: color.balanceLabel, fontSize: 14, flexShrink: 1 },
  balanceNumber: { color: color.white, fontSize: 23, fontWeight: "700", fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "right" },
  transaction: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 10, paddingHorizontal: 4, minHeight: 65 },
  direction: { width: 34, height: 34, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: color.mint },
  directionOut: { backgroundColor: "#f6e5e1" },
  transactionAmount: { maxWidth: "42%", textAlign: "right" },
  chart: { flexDirection: "row", gap: 6 },
  column: { flex: 1, alignItems: "center", gap: 4 },
  bars: { width: "100%", height: 67, alignItems: "flex-end", flexDirection: "row", gap: 4, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: color.line },
  bar: { flex: 1, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
});
