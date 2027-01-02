import Ionicons from "@expo/vector-icons/Ionicons";
import { applicationId } from "expo-application";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { chatModels, efforts } from "./agent.ts";
import { useDeviceSettings } from "./device.tsx";
import { signOut } from "./kestrel.ts";
import { effortKey, fastKey, modelKey, readPreferences } from "./preferences.ts";
import { ocrModelKey, ocrModels, selectedOcr } from "./scratch-ai.ts";
import { signIn, useSignedIn } from "./sign-in.ts";
import { appName, Button, color, ui } from "./ui.tsx";

const labels = {
  "gpt-5.4-mini": "GPT-5.4 mini", "gpt-6-luna": "GPT-6 Luna", "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.3-astra": "GPT-6.3 Astra",
  low: "Low", medium: "Medium", high: "High",
};
const pickers = {
  "Assistant model": { key: modelKey, values: chatModels, hint: "Used for your next chat message." },
  "Reasoning effort": { key: effortKey, values: efforts, hint: "Higher effort can take longer and cost more." },
  "Scratch OCR model": { key: ocrModelKey, values: ocrModels, hint: "Reads handwriting and receipts in Scratch." },
};
type Picker = keyof typeof pickers;
type Page = "Settings" | "Inference" | "App security" | "Reminders" | "Kestrel" | Picker;
type Icon = ComponentProps<typeof Ionicons>["name"];

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return <View style={{ gap: 7 }}>
    {title && <Text accessibilityRole="header" style={styles.caption}>{title}</Text>}
    <View style={styles.group}>{children}</View>
  </View>;
}

function Row({ icon, title, detail, open, last, disabled }: {
  icon?: Icon; title: string; detail: string; open: () => void; last?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" onPress={open} disabled={disabled}
    accessibilityState={{ disabled }} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    {icon && <View style={styles.icon}><Ionicons name={icon} size={21} color={color.green} /></View>}
    <View style={[styles.content, !last && styles.line]}>
      <View style={ui.fill}>
        <Text style={styles.label}>{title}</Text>
        <Text style={icon ? ui.muted : styles.value}>{detail}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={color.muted} />
    </View>
  </Pressable>;
}

function ChoiceList({ picker, value, close }: { picker: Picker; value: string; close: () => void }) {
  const [failed, setFailed] = useState(false);
  const { key, values, hint } = pickers[picker];
  function select(id: string) {
    try {
      Storage.setItemSync(key, id);
      close();
    } catch { setFailed(true); }
  }
  return <>
    <Group>
      <View accessibilityRole="radiogroup" accessibilityLabel={picker}>
        {values.map((id, index) => {
          const checked = value === id;
          return <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked }}
            onPress={() => select(id)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
            <View style={[styles.content, index < values.length - 1 && styles.line]}>
              <Text style={[styles.label, ui.fill, checked && styles.selected]}>{labels[id]}</Text>
              <Ionicons name={checked ? "radio-button-on" : "radio-button-off"} size={24}
                color={checked ? color.green : color.muted} />
            </View>
          </Pressable>;
        })}
      </View>
    </Group>
    {failed && <Text accessibilityRole="alert" style={ui.error}>Could not save your choice. Try again.</Text>}
    <Text style={styles.note}>{hint}</Text>
  </>;
}

function FastMode({ model, fast }: ReturnType<typeof readPreferences>) {
  const [enabled, setEnabled] = useState(fast);
  const [failed, setFailed] = useState(false);
  function toggle(value: boolean) {
    try {
      Storage.setItemSync(fastKey(model), value ? "1" : "0");
      setEnabled(value);
      setFailed(false);
    } catch { setFailed(true); }
  }
  return <View style={styles.row}>
    <View style={styles.content}>
      <View style={ui.fill}>
        <Text style={styles.label}>Fast mode</Text>
        <Text style={ui.muted}>Faster replies cost more. Applies to new messages with {labels[model]}.</Text>
        {failed && <Text accessibilityRole="alert" style={ui.error}>Could not save Fast mode. Try again.</Text>}
      </View>
      <Switch accessibilityLabel={"Fast mode for " + labels[model]} value={enabled}
        trackColor={{ true: color.green }} onValueChange={toggle} />
    </View>
  </View>;
}

function Inference({ open, values, chat }: {
  open: (page: Picker) => void; values: Record<Picker, keyof typeof labels>; chat: ReturnType<typeof readPreferences>;
}) {
  const stable = applicationId === "com.nasooholabi.saddlebag.stable";
  function choice(title: Picker, last = true) {
    return <Row title={title} detail={labels[values[title]]} open={() => open(title)} last={last} />;
  }
  return <>
    <Group title="Chat">
      {choice("Assistant model", false)}
      {choice("Reasoning effort", !stable)}
      {stable && <FastMode {...chat} />}
    </Group>
    <Group title="Scratch">{choice("Scratch OCR model")}</Group>
    <Text style={styles.note}>When you send a message, Kestrel forwards attached photos, recent chat and requested ledger details to OpenAI. API charges apply.
      {stable && " To reduce data use, Kestrel keeps up to 32 KiB of chat text in memory for up to two minutes."}</Text>
  </>;
}

function DeviceOption({ security, device }: { security: boolean; device: ReturnType<typeof useDeviceSettings> }) {
  const { lock, scheduled, busy, toggleLock, toggleReminder } = device;
  const title = security ? "App lock" : "Daily review";
  return <>
    <Group>
      <View style={styles.row}>
        <View style={styles.content}>
          <Text style={[styles.label, ui.fill]}>{title}</Text>
          <Switch accessibilityLabel={title} value={security ? lock : !!scheduled}
            disabled={busy || (!security && scheduled === undefined)} trackColor={{ true: color.green }}
            onValueChange={() => void (security ? toggleLock() : toggleReminder())} />
        </View>
      </View>
    </Group>
    <Text style={styles.note}>{security
      ? "Use your fingerprint or device screen lock to open " + appName + " on launch or after 1 minute away. Confirm your identity to turn app lock on or off."
      : "Get a reminder to review your ledger every day around 8 PM local time."}</Text>
  </>;
}

function Account({ signedIn }: { signedIn: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function connect() {
    setBusy(true);
    setError("");
    try { if (signedIn) await signOut(); else await signIn(); }
    catch { setError(signedIn ? "Could not complete sign-out. Check your connection and try again." :
      "Could not sign in to Kestrel. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return <View style={ui.section}>
    <Text style={styles.label}>{signedIn ? "Signed in" : "Signed out"}</Text>
    <Text style={ui.body}>{signedIn ? "Sign out to revoke access to chat and Scratch on this device." :
      "Sign in through your browser to use chat and Scratch on this device."}</Text>
    {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
    <Button label={signedIn ? "Sign out" : "Sign in to Kestrel"} variant={signedIn ? "secondary" : undefined}
      disabled={busy} onPress={() => void connect()} />
  </View>;
}

export function Settings({ back, backLabel, exportBackup, exporting }: {
  back?: () => void; backLabel?: string; exportBackup?: () => void; exporting?: boolean;
}) {
  const [page, setPage] = useState<Page>("Settings");
  const device = useDeviceSettings();
  const signedIn = useSignedIn();
  const chat = readPreferences();
  const values = {
    "Assistant model": chat.model, "Reasoning effort": chat.effort,
    "Scratch OCR model": selectedOcr(Storage.getItemSync(ocrModelKey)),
  };
  const root = page === "Settings";
  const parent = page in pickers ? "Inference" : "Settings";
  useEffect(() => {
    if (root) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { setPage(parent); return true; });
    return () => sub.remove();
  }, [root, parent]);

  return <>
    <View style={styles.header}>
      {(!root || back) && <Pressable accessibilityRole="button" accessibilityLabel={root ? backLabel : "Back to " + parent}
        style={styles.back} onPress={root ? back : () => setPage(parent)}>
        <Ionicons name="arrow-back" size={25} color={color.ink} />
      </Pressable>}
      <Text accessibilityRole="header" style={[ui.fill, root ? styles.title : ui.title]}>{page}</Text>
    </View>
    <ScrollView key={page} contentContainerStyle={styles.list}>
      {page === "Settings" ? <>
        <Group title="Assistant">
          <Row icon="options-outline" title="Inference"
            detail={labels[chat.model] + " · " + labels[chat.effort] + " reasoning" + (chat.fast ? " · Fast" : "")}
            open={() => setPage("Inference")} />
          <Row icon="person-outline" title="Kestrel" detail={signedIn ? "Signed in" : "Sign in for chat and Scratch"}
            open={() => setPage("Kestrel")} last />
        </Group>
        <Group title="On this device">
          <Row icon="shield-checkmark-outline" title="App security" detail={device.lock ? "App lock on" : "App lock off"}
            open={() => setPage("App security")} />
          <Row icon="notifications-outline" title="Reminders" detail={device.scheduled === undefined ? "Daily review" :
            device.scheduled ? "Daily review around 8 PM" : "Daily review off"} open={() => setPage("Reminders")} last />
        </Group>
        {exportBackup && <Group title="Ledger">
          <Row icon="download-outline" title="Export backup" detail={exporting ? "Preparing backup…" : "Save a copy of your ledger"}
            open={exportBackup} disabled={exporting} last />
        </Group>}
      </> : page === "Inference" ? <Inference open={setPage} values={values} chat={chat} /> :
        page === "Kestrel" ? <Account signedIn={signedIn} /> :
        page === "App security" || page === "Reminders" ? <DeviceOption security={page === "App security"} device={device} /> :
        <ChoiceList picker={page} value={values[page]} close={() => setPage("Inference")} />}
    </ScrollView>
  </>;
}

const styles = StyleSheet.create({
  header: { ...ui.row, minHeight: 68, paddingHorizontal: 18, paddingVertical: 10 },
  back: { width: 48, height: 48, marginLeft: -10, justifyContent: "center", alignItems: "center" },
  title: { color: color.ink, fontSize: 29, fontWeight: "700", letterSpacing: -0.7 },
  list: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 36, gap: 22 },
  caption: { color: color.muted, fontSize: 14, fontWeight: "600", paddingHorizontal: 12 },
  group: { backgroundColor: color.paper, borderRadius: 20, overflow: "hidden" },
  row: { ...ui.row, paddingLeft: 16, gap: 13 },
  content: { ...ui.row, flex: 1, minHeight: 60, paddingVertical: 15, paddingRight: 16 },
  icon: { width: 38, height: 38, borderRadius: 19, backgroundColor: color.mint, alignItems: "center", justifyContent: "center" },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  pressed: { backgroundColor: color.mint },
  label: { color: color.ink, fontSize: 17, fontWeight: "500", lineHeight: 24 },
  value: { color: color.green, fontSize: 15, lineHeight: 22 },
  selected: { color: color.green, fontWeight: "700" },
  note: { ...ui.body, color: color.muted, paddingHorizontal: 12 },
});
