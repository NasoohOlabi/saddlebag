import type { ReactNode } from "react";
import { applicationId, applicationName } from "expo-application";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

export const appName = applicationName ?? "Saddlebag";
const dev = applicationId === "com.nasooholabi.saddlebag";
export const color = dev ? {
  background: "#f1eff9", paper: "#fdfcff", ink: "#221a3d", muted: "#605777",
  line: "#ded9ef", green: "#5835ad", mint: "#e5ddff", dark: "#302066",
  balanceLine: "#59468c", balanceLabel: "#ded5ff",
  gold: "#bb793b", red: "#a43d34", white: "#ffffff",
} : {
  balanceLine: "#3a6559", balanceLabel: "#c2ded3",
  background: "#edf1ee", paper: "#fbfcfa", ink: "#152b25", muted: "#52675f",
  line: "#d8e1da", green: "#175a48", mint: "#d5ebe0", dark: "#103b32",
  gold: "#c9934b", red: "#a43d34", white: "#ffffff",
};

export const ui = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stack: { gap: 12 },
  fill: { flex: 1 },
  body: { color: color.ink, fontSize: 15, lineHeight: 22 },
  muted: { color: color.muted, fontSize: 13, lineHeight: 19 },
  label: { color: color.ink, fontSize: 14, fontWeight: "600" },
  title: { color: color.ink, fontSize: 19, fontWeight: "700" },
  amount: { color: color.ink, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] },
  section: { padding: 16, gap: 12, backgroundColor: color.paper, borderRadius: 16, borderWidth: 1, borderColor: color.line },
  divider: { borderBottomWidth: 1, borderBottomColor: color.line },
  field: { color: color.ink, fontSize: 16, minHeight: 48, paddingVertical: 10, paddingHorizontal: 12,
    borderWidth: 1, borderColor: color.line, borderRadius: 10, backgroundColor: color.white },
  error: { color: color.red, fontSize: 14, lineHeight: 20 },
});

const styles = StyleSheet.create({
  button: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 11, justifyContent: "center", alignItems: "center", backgroundColor: color.green },
  secondary: { backgroundColor: color.mint },
  danger: { backgroundColor: "#f6e5e1" },
  buttonText: { color: color.white, fontWeight: "700", fontSize: 14, textAlign: "center" },
  chip: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderRadius: 9, backgroundColor: color.background },
  selected: { backgroundColor: color.mint },
});

export function Button({ label, onPress, variant, disabled }: {
  label: string; onPress: () => void; variant?: "secondary" | "danger"; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, variant && styles[variant], (pressed || disabled) && { opacity: 0.6 }]}>
    <Text style={[styles.buttonText, variant && { color: variant === "danger" ? color.red : color.green }]}>{label}</Text>
  </Pressable>;
}

export function Choices<T extends string>({ label, values, value, onChange, display }: {
  label: string; values: readonly T[]; value: T | undefined; onChange: (value: T) => void; display?: (value: T) => string;
}) {
  return <View style={{ gap: 6 }}>
    <Text style={ui.label}>{label}</Text>
    <View style={ui.wrap}>{values.map(item => <Pressable key={item} accessibilityRole="radio"
      accessibilityState={{ checked: item === value }} onPress={() => onChange(item)}
      style={[styles.chip, item === value && styles.selected]}>
      <Text style={ui.label}>{display ? display(item) : item}</Text>
    </Pressable>)}</View>
  </View>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={{ gap: 5 }}>
    <Text style={ui.label}>{label}</Text>
    <TextInput autoCapitalize="none" placeholderTextColor={color.muted} {...props} accessibilityLabel={label} style={ui.field} />
  </View>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={ui.section}><Text accessibilityRole="header" style={ui.title}>{title}</Text>{children}</View>;
}
