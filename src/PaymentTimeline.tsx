import { chatColor as color } from "./chat-color.ts";
﻿import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { EntryRecord } from "./ledger.ts";
import { paymentDays } from "./payment-days.ts";
import { ui } from "./ui.tsx";

const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const states = {
  logged: ["checkmark", color.green, color.mint, "Saved"],
  pending: ["time-outline", "#ffcb80", "#3d2c19", "Draft"],
  missing: ["alert", color.red, "#39201f", "No payment logged"],
} as const;

export function PaymentTimeline({ records, drafts, date, last, select, busy }: {
  records: EntryRecord[]; drafts: EntryRecord[]; date: string; last: string | null;
  select: (day: string) => void; busy: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const { days, missing } = paymentDays(records, drafts, date, last);
  const end = Math.max(7, days.length - offset);
  const week = days.slice(end - 7, end);
  return <View style={styles.panel}>
    <View style={ui.row}>
      <Text style={[ui.fill, styles.title, !!missing && { color: color.red }]}>
        {missing ? missing + (missing === 1 ? " day" : " days") + " without a payment logged" : "Payment history"}
      </Text>
      {days.length > 7 && ([-1, 1] as const).map(direction => {
        const disabled = direction < 0 ? end === 7 : end === days.length;
        return <Pressable key={direction} accessibilityRole="button" disabled={disabled}
          accessibilityLabel={direction < 0 ? "Earlier days" : "Later days"}
          style={styles.arrow} onPress={() => setOffset(Math.max(0, Math.min(days.length - 7, offset - direction * 7)))}>
          <Ionicons name={direction < 0 ? "chevron-back" : "chevron-forward"} color={disabled ? color.line : color.green} size={19} />
        </Pressable>;
      })}
    </View>
    <View style={{ flexDirection: "row", gap: 4 }}>
      {week.map(day => {
        const context = last && day.date <= last && day.status === "missing";
        const [icon, ink, background, label] = states[day.status];
        const tint = context ? color.muted : ink;
        return <Pressable key={day.date} accessibilityRole="button" accessibilityLabel={day.date + ", " + label}
          disabled={busy} onPress={() => select(day.date)}
          style={({ pressed }) => [styles.day, { backgroundColor: context ? color.background : background, opacity: pressed ? 0.6 : 1 }]}>
          <Text style={{ color: tint, fontSize: 11 }}>{month[Number(day.date.slice(5, 7)) - 1]}</Text>
          <Text style={{ color: tint, fontWeight: "700" }}>{Number(day.date.slice(-2))}</Text>
          <Ionicons name={context ? "remove" : icon} size={15} color={tint} />
        </Pressable>;
      })}
    </View>
    <Text style={styles.hint}>{missing >= 3 ? "Spent nothing, or logged nothing? Tap a red day and log one payment." :
      missing ? "Tap a red day. What did you pay for?" : "Tap a day to add another payment."}</Text>
  </View>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: color.background, paddingVertical: 6, borderRadius: 12, gap: 7 },
  title: { fontSize: 15, fontWeight: "700", color: color.ink },
  arrow: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  day: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 9, paddingVertical: 5 },
  hint: { fontSize: 13, color: color.muted },
});
