import Ionicons from "@expo/vector-icons/Ionicons";
import Storage from "expo-sqlite/kv-store";
import { useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatModels } from "./agent.ts";
import { modelKey, readPreferences } from "./preferences.ts";
import { color, ui } from "./ui.tsx";

type Model = typeof chatModels[number];
const names: Record<Model, string> = {
  "gpt-5.4-mini": "Mini", "gpt-6-luna": "Luna", "gpt-6.1-terra": "Terra",
  "gpt-6.2-sol": "Sol", "gpt-6.3-astra": "Astra",
};

export function ChatModel({ disabled }: { disabled: boolean }) {
  const dark = useColorScheme() === "dark";
  const insets = useSafeAreaInsets();
  const ink = dark ? color.white : color.ink;
  const accent = dark ? "#93e6c3" : color.green;
  const surface = dark ? "#242424" : color.paper;
  const [selected, setSelected] = useState(() => readPreferences().model);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = () => setOpen(false);

  function choose(id: Model) {
    try {
      Storage.setItemSync(modelKey, id);
      setSelected(id);
      close();
    } catch { setFailed(true); }
  }

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`Chat model, ${names[selected]}`}
      accessibilityState={{ disabled, expanded: open }} disabled={disabled}
      onPress={() => { Keyboard.dismiss(); setFailed(false); setOpen(true); }}
      style={({ pressed }) => [styles.trigger, (pressed || disabled) && styles.dim]}>
      <Text style={[ui.label, { color: ink }]}>{names[selected]}</Text>
      <Ionicons name="chevron-down" size={14} color={ink} />
    </Pressable>
    <Modal visible={open && !disabled} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close model picker"
          style={StyleSheet.absoluteFill} onPress={close} />
        <View style={[styles.sheet, { backgroundColor: surface, paddingBottom: insets.bottom + 12 }]}>
          <View style={[styles.handle, { backgroundColor: dark ? "#606060" : color.line }]} />
          <Text accessibilityRole="header" style={[ui.title, styles.title, { color: ink }]}>Chat model</Text>
          <ScrollView accessibilityRole="radiogroup" accessibilityLabel="Chat model">
            {chatModels.map(id => {
              const checked = selected === id;
              return <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked }}
                onPress={() => choose(id)} style={({ pressed }) => [ui.between, styles.option,
                  checked && { backgroundColor: dark ? "#243d34" : color.mint }, pressed && styles.dim]}>
                <Text style={[styles.name, { color: checked ? accent : ink }]}>{names[id]}</Text>
                {checked && <Ionicons name="checkmark" size={22} color={accent} />}
              </Pressable>;
            })}
          </ScrollView>
          {failed && <Text accessibilityRole="alert" style={{ color: dark ? "#ffaaa4" : color.red }}>
            Couldn’t save the model. Try again.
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
});
