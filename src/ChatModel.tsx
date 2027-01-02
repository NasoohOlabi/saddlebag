import { chatColor as color } from "./chat-color.ts";
import Ionicons from "@expo/vector-icons/Ionicons";
import Storage from "expo-sqlite/kv-store";
import { useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatModels } from "./agent.ts";
import { fastKey, modelKey, readPreferences } from "./preferences.ts";
import { ui } from "./ui.tsx";

type Model = typeof chatModels[number];
const names: Record<Model, string> = {
  "gpt-5.4-mini": "Mini", "gpt-6-luna": "Luna", "gpt-6.1-terra": "Terra",
  "gpt-6.2-sol": "Sol", "gpt-6.3-astra": "Astra",
};

export function ChatModel({ disabled }: { disabled: boolean }) {

  const insets = useSafeAreaInsets();
  const ink = color.ink;
  const accent = color.green;
  const surface = color.surface;
  const [{ model: selected, fast }, setPreferences] = useState(readPreferences);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = () => setOpen(false);

  function choose(id: Model) {
    try {
      const savedFast = Storage.getItemSync(fastKey(id)) === "1";
      Storage.setItemSync(modelKey, id);
      setPreferences(previous => ({ ...previous, model: id, fast: savedFast }));
      setFailed(false);
    } catch { setFailed(true); }
  }

  function chooseSpeed(value: boolean) {
    try {
      Storage.setItemSync(fastKey(selected), value ? "1" : "0");
      setPreferences(previous => ({ ...previous, fast: value }));
      setFailed(false);
    } catch { setFailed(true); }
  }

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`Chat model, ${names[selected]}, ${fast ? "Fast" : "Standard"} speed`}
      accessibilityState={{ disabled, expanded: open }} disabled={disabled}
      onPress={() => { Keyboard.dismiss(); setFailed(false); setOpen(true); }}
      style={({ pressed }) => [styles.trigger, (pressed || disabled) && styles.dim]}>
      {fast && <Ionicons name="flash" size={14} color={accent} />}
      <Text style={[ui.label, { color: ink, fontSize: 13 }]}>{names[selected]}</Text>
      <Ionicons name="chevron-down" size={14} color={ink} />
    </Pressable>
    <Modal visible={open && !disabled} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close model picker"
          style={StyleSheet.absoluteFill} onPress={close} />
        <View style={[styles.sheet, { backgroundColor: surface, paddingBottom: insets.bottom + 12 }]}>
          <View style={[styles.handle, { backgroundColor: color.muted }]} />
          <View style={ui.between}>
            <Text accessibilityRole="header" style={[ui.title, styles.title, { color: ink }]}>Chat model</Text>
            <Pressable accessibilityRole="button" onPress={close}
              style={({ pressed }) => [styles.trigger, pressed && styles.dim]}>
              <Text style={[styles.name, { color: accent }]}>Done</Text>
            </Pressable>
          </View>
          <ScrollView>
            <View accessibilityRole="radiogroup" accessibilityLabel="Chat model">
              {chatModels.map(id => {
                const checked = selected === id;
                return <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked }}
                  onPress={() => choose(id)} style={({ pressed }) => [ui.between, styles.option,
                    checked && { backgroundColor: color.mint }, pressed && styles.dim]}>
                  <Text style={[styles.name, { color: checked ? accent : ink }]}>{names[id]}</Text>
                  {checked && <Ionicons name="checkmark" size={22} color={accent} />}
                </Pressable>;
              })}
            </View>
            <Text style={[ui.label, styles.speedTitle]}>{names[selected]} speed</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={names[selected] + " speed"} style={styles.speeds}>
              {["Standard", "Fast"].map(label => {
                const value = label === "Fast";
                const checked = fast === value;
                return <Pressable key={label} accessibilityRole="radio" accessibilityState={{ checked }}
                  accessibilityLabel={value ? "Fast, costs more" : "Standard"}
                  onPress={() => chooseSpeed(value)}
                  style={({ pressed }) => [styles.segment, checked && styles.active, pressed && styles.dim]}>
                  <Text style={[ui.label, { color: checked ? color.background : ink }]}>{label}</Text>
                </Pressable>;
              })}
            </View>
            <Text style={styles.warning}>Fast costs more.</Text>
          </ScrollView>
          {failed && <Text accessibilityRole="alert" style={{ color: color.red }}>
            Couldn’t save your selection. Try again.
          </Text>}
        </View>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  trigger: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, minHeight: 44 },
  dim: { opacity: 0.55 },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.46)" },
  sheet: { maxHeight: "90%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16 },
  handle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: 10 },
  title: { marginHorizontal: 14, marginVertical: 18 },
  option: { minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  name: { fontSize: 16, fontWeight: "600" },
  speedTitle: { marginHorizontal: 14, marginTop: 16, marginBottom: 8, color: color.ink },
  speeds: { flexDirection: "row", backgroundColor: color.paper, padding: 3, borderRadius: 15 },
  segment: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  active: { backgroundColor: color.green },
  warning: { color: color.muted, marginHorizontal: 14, marginVertical: 8 },
});
