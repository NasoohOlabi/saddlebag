import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { EditRequest } from "./editor.tsx";
import type { EntryRecord } from "./ledger.ts";
import { money, today } from "./format.ts";
import { recurringAnalysis, schedules } from "./recurring.ts";
import { Button, Choices, color, Section, ui } from "./ui.tsx";

const styles = StyleSheet.create({
  date: { width: 52, alignItems: "center", paddingVertical: 6, backgroundColor: color.background, borderRadius: 10 },
  day: { fontSize: 20, fontWeight: "700", color: color.green },
  line: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10 },
  track: { height: 6, backgroundColor: color.mint, borderRadius: 3, overflow: "hidden" },
  bar: { height: 6, backgroundColor: color.green },
  warning: { color: color.red },
});
const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const amountText = (t: { currency: string; amount: number; estimated?: boolean }) =>
  (t.estimated ? "≈ " : "") + money(t.currency, t.amount);

export function RecurringPayments({ records, edit }: { records: EntryRecord[]; edit: (request: EditRequest) => void }) {
  const [mode, setMode] = useState<"Schedule" | "Budget">("Schedule");
  const [open, setOpen] = useState("");
  const [all, setAll] = useState(false);
  const rows = schedules(records);
  const now = today();
  const report = recurringAnalysis(rows.map(r => r.entry), now);
  const upcoming = rows.filter(({ entry: p }) => p.nextDue && p.nextDue >= now && p.nextDue < report.untilExclusive);
  const groups = [
    { title: "Next 30 days", items: upcoming },
    { title: "Past due · review", items: rows.filter(r => r.entry.nextDue && r.entry.nextDue < now), overdue: true },
    { title: "No due date", items: rows.filter(r => !r.entry.nextDue) },
    { title: "Later", items: rows.filter(r => r.entry.nextDue && r.entry.nextDue >= report.untilExclusive) },
  ];
  return <Section title="Recurring payments">
    {!rows.length ? <Text style={ui.body}>Add a bill or subscription to see upcoming charges and plan your monthly budget.</Text> : <>
      <Choices label={rows.length + (rows.length === 1 ? " payment" : " payments")} values={["Schedule", "Budget"] as const} value={mode} onChange={setMode} />
      {mode === "Schedule" ? <>
        <View style={ui.stack}>
          <Text style={ui.label}>Due in the next 30 days</Text>
          {report.next30Days.map(t => <Text style={ui.title} key={t.currency}>{amountText(t)}</Text>)}
          <Text style={ui.muted}>{report.renewalCount === 0 ? "No dated charges in this window." :
            report.renewalCount === 1 ? "1 scheduled charge" : report.renewalCount + " scheduled charges"}
            {report.renewalCount > upcoming.length ? " including repeat renewals" : ""}</Text>
          {!!report.pastDueCount && <Text style={styles.warning}>{report.pastDueCount} past due · {report.pastDueOnce.map(amountText).join(" + ")} counted once, outside the forecast</Text>}
          {!!report.undatedCount && <Text style={ui.muted}>{report.undatedCount} without a due date · excluded from forecast</Text>}
        </View>
        {groups.map(group => {
          if (!group.items.length) return null;
          return <View style={ui.stack} key={group.title}>
            <View style={ui.divider} />
            <Text style={[ui.label, group.overdue && styles.warning]}>{group.title} ({group.items.length})</Text>
            {group.items.slice(0, all ? undefined : 2).map(row => {
              const p = row.entry;
              const date = p.nextDue;
              const expanded = open === row.id;
              return <View key={row.id} style={ui.stack}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setOpen(expanded ? "" : row.id)} style={styles.line}>
                  <View style={styles.date}>
                    {date ? <>
                      <Text style={ui.muted}>{months[Number(date.slice(5, 7)) - 1]}</Text>
                      <Text style={[styles.day, group.overdue && styles.warning]}>{Number(date.slice(8))}</Text>
                      {date.slice(0, 4) !== now.slice(0, 4) && <Text style={ui.muted}>{date.slice(0, 4)}</Text>}
                    </> : <Ionicons name="calendar-outline" color={color.muted} size={22} />}
                  </View>
                  <View style={ui.fill}>
                    <Text style={ui.label}>{p.description}</Text>
                    <Text style={ui.muted}>{date === now ? "Today · " : ""}{p.interval}</Text>
                  </View>
                  <Text style={[ui.amount, { maxWidth: "42%" }]}>{amountText({ ...p, estimated: p.amountEstimated })}</Text>
                  <Ionicons name={expanded ? "chevron-up" : "chevron-down"} color={color.muted} size={16} />
                </Pressable>
                {expanded && <>
                  <Text style={ui.muted}>{p.account ? p.account + " · " : ""}Last paid {p.lastPaid ?? "not recorded"}</Text>
                  <View style={ui.wrap}>
                    <Button label="Record expense" onPress={() => edit({ kind: "transaction", paymentId: row.id,
                      draft: { kind: "transaction", category: "Expense", date: today(), description: p.description,
                        currency: p.currency, amount: -p.amount, account: p.account ?? "", amountEstimated: p.amountEstimated } })} />
                    <Button label="Edit" variant="secondary" onPress={() => edit({ kind: "recurring", record: row })} />
                  </View>
                </>}
              </View>;
            })}
          </View>;
        })}
        {groups.some(g => g.items.length > 2) && <Button variant="secondary" label={all ? "Show fewer" : "Show all payments"} onPress={() => setAll(!all)} />}
      </> : <>
        {report.annualBudget.map(total => {
          const costs = rows.filter(r => r.entry.currency === total.currency).map(({ id, entry: p }) =>
            ({ id, p, monthly: p.interval === "Annual" ? p.amount / 12 : p.amount })).sort((a,b) => b.monthly - a.monthly);
          const sum = costs.reduce((acc, item) => acc + item.monthly, 0);
          return <View key={total.currency} style={ui.stack}>
            <View style={ui.divider} />
            <Text style={ui.title}>{amountText({ ...total, amount: sum })} / month</Text>
            <Text style={ui.body}>{amountText(total)} / year</Text>
            {costs.map(({ id, p, monthly }) => <View key={id} style={{ gap: 6 }}>
              <View style={ui.between}>
                <Text style={[ui.label, ui.fill]}>{p.description}</Text>
                <Text style={ui.body}>{amountText({ currency: p.currency, amount: monthly, estimated: p.amountEstimated })}</Text>
              </View>
              <View style={styles.track}><View style={[styles.bar, { width: (100 * monthly / sum) + "%" as `${number}%` }]} /></View>
            </View>)}
          </View>;
        })}
        <Text style={ui.muted}>Bars show each payment’s share of its currency’s monthly budget. All plans count, even without dates. Annual bills are spread over 12 months. A 30-day bill counts once per month and may renew more often.</Text>
      </>}
    </>}
    <Button label="Add recurring payment" variant="secondary" onPress={() => edit({ kind: "recurring" })} />
  </Section>;
}
