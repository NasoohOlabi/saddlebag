import { chatColor as color } from "./chat-color.ts";
import Ionicons from "@expo/vector-icons/Ionicons";
import { reconcile } from "./reconcile.ts";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { money, today } from "./format.ts";
import type { Entry, EntryRecord } from "./ledger.ts";
import { Button, ui } from "./ui.tsx";

function summary(entry: Entry) {
  switch (entry.kind) {
    case "transaction":
      return [entry.description, money(entry.currency, entry.amount), [
        entry.account, entry.date, entry.time, entry.dateBasis, entry.category,
      ].filter(Boolean).join(" · ")];
    case "balance":
      return [entry.account, money(entry.currency, entry.amount), `Balance · ${entry.date}`];
    case "pendingIncome":
      return [entry.description, money(entry.currency, entry.amount), `Pending income · ${entry.period}`];
    case "recurring":
      return [entry.description, money(entry.currency, entry.amount), [
        entry.interval, entry.account, entry.lastPaid && `Paid ${entry.lastPaid}`,
        entry.nextDue && `Due ${entry.nextDue}`, entry.anchorDay && `Day ${entry.anchorDay}`,
      ].filter(Boolean).join(" · ")];
    case "gold":
      return [entry.description, entry.costUsd == null ? "Cost unknown" : money("USD", entry.costUsd),
        [entry.karat, `${entry.grams} g`, entry.purchasedOn && `Bought ${entry.purchasedOn}`,
          `Recorded ${entry.recordedOn}`].filter(Boolean).join(" · ")];
    case "quote":
      return [`${entry.karat} gold`, `${money("USD", entry.usdPerGram)}/g`, [entry.date, entry.source].filter(Boolean).join(" · ")];
    case "exchangeQuote":
      return ["Exchange rate", `Buy ${entry.buy} · Sell ${entry.sell}`, entry.date];
  }
}

type Props = {
  records: EntryRecord[];
  since?: string;
  drafts: EntryRecord[];
  reviewing: boolean;
  busy: boolean;
  onToggle: () => void;
  onEdit: (row: EntryRecord) => void;
  onDiscard: (row: EntryRecord) => void;
  onSave: () => void;
};

function Remaining({ records, drafts, since }: Pick<Props, "records" | "drafts" | "since">) {
  const { rows } = reconcile(records, drafts, today(), since);
  if (!rows.length) return null;
  return <View style={styles.remaining} accessibilityLiveRegion="polite">
    <Text style={styles.title}>Still unexplained after drafts</Text>
    {rows.map(({ account, currency, gap, estimated }) => (
      <View key={JSON.stringify([account, currency])} style={ui.between}>
        <Text style={[styles.account, ui.fill]}>{account}</Text>
        <Text style={[styles.amount, { color: gap === null ? color.red : gap === 0 ? color.green : color.ink }]}>
          {gap === null ? "Check account / currency" :
            (estimated ? "≈ " : "") + (gap === 0 ? "Balanced" :
              money(currency, Math.abs(gap)) + (gap > 0 ? " short" : " extra"))}
        </Text>
      </View>
    ))}
  </View>;
}

export function DraftReview({ records, since, drafts, reviewing, busy, onToggle, onEdit, onDiscard, onSave }: Props) {
  if (!drafts.length) return null;
  return <View style={styles.panel}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: reviewing }}
      onPress={onToggle} style={({ pressed }) => [styles.toggle, pressed && styles.dim]}>
      <Text style={[styles.title, ui.fill]}>{reviewing ? "Hide drafts" : "Review drafts"} ({drafts.length})</Text>
      <Ionicons name={reviewing ? "chevron-up" : "chevron-down"} size={18} color={color.green} />
    </Pressable>
    {reviewing && <>
      {since && <Remaining records={records} drafts={drafts} since={since} />}
      {drafts.map((row, index) => {
        const { entry } = row;
        const [title, amount, details] = summary(entry);
        const estimated = ("amountEstimated" in entry && entry.amountEstimated) || (entry.kind === "gold" && entry.approximate);
        const label = `draft ${index + 1}, ${title}, ${estimated ? "estimated " : ""}${amount}`;
        return <View key={row.id} style={[styles.row, ui.divider, { borderBottomColor: color.line }]}>
          <View style={ui.fill}>
            <Text style={styles.name}>{title}  <Text style={styles.title}>{estimated && "Est. "}{amount}</Text></Text>
            <Text style={styles.details}>{details}</Text>
            {"note" in entry && !!entry.note && <Text style={styles.details}>{entry.note}</Text>}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${label}`} disabled={busy}
            onPress={() => onEdit(row)} style={({ pressed }) => [styles.icon, (busy || pressed) && styles.dim]}>
            <Ionicons name="pencil-outline" size={18} color={color.green} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Discard ${label}`} disabled={busy}
            onPress={() => onDiscard(row)} style={({ pressed }) => [styles.icon, (busy || pressed) && styles.dim]}>
            <Ionicons name="trash-outline" size={18} color={color.red} />
          </Pressable>
        </View>;
      })}
      <Button label={`Save all (${drafts.length})`} disabled={busy} onPress={onSave} />
    </>}
  </View>;
}

const styles = StyleSheet.create({
  remaining: { paddingHorizontal: 12, paddingVertical: 10, gap: 5, borderBottomWidth: 1, borderBottomColor: color.line },
  account: { fontSize: 13, color: color.muted },
  amount: { fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"], maxWidth: "68%", textAlign: "right" },
  panel: { backgroundColor: color.paper, borderRadius: 12 },
  toggle: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: 12,
    backgroundColor: color.surface, borderRadius: 12 },
  title: { color: color.green, fontWeight: "700", fontSize: 14, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: 12, paddingRight: 4 },
  name: { color: color.ink, fontWeight: "600", fontSize: 14 },
  details: { color: color.muted, fontSize: 12 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.45 },
});
