import * as SecureStore from "expo-secure-store";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Alert, Keyboard, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ask, ChatError, model, type Message } from "./agent.ts";
import { Editor } from "./editor.tsx";
import type { Entry, EntryRecord } from "./ledger.ts";
import { Button, Field, Section, ui } from "./ui.tsx";

const secret = "saddlebag.openai";
const history = "assistant.history";
const privacy = "When you send a message, OpenAI receives recent chat and requested ledger details. API charges apply.";

export function Settings({ chat }: { chat: () => void }) {
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void SecureStore.getItemAsync(secret).then(value => setSaved(!!value))
      .catch(() => { setSaved(false); setError("Couldn’t read secure storage. Try saving a new key."); });
  }, []);

  async function change(remove: boolean) {
    if (!remove && !/^sk-[A-Za-z0-9_-]{16,}$/.test(key.trim())) {
      setError("Enter an OpenAI API key starting with sk-.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (remove) await SecureStore.deleteItemAsync(secret);
      else await SecureStore.setItemAsync(secret, key.trim());
      setKey("");
      setSaved(!remove);
      Keyboard.dismiss();
    } catch { setError("Couldn’t update secure storage. Try again."); }
    finally { setBusy(false); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 14 }}>
    <Section title="OpenAI">
      <Text style={ui.body}>{saved ? "Key saved on this phone" : "Connect your own API key"}</Text>
      <Text style={ui.muted}>The key is encrypted on this device and excluded from ledger backups. Use a dedicated, restricted key.</Text>
      <Field label="OpenAI API key" placeholder={saved ? "Enter a replacement key" : "sk-…"}
        secureTextEntry autoCorrect={false} autoComplete="off" importantForAutofill="no"
        editable={!busy} value={key} onChangeText={setKey} maxLength={1024} />
      {error && <Text style={ui.error}>{error}</Text>}
      <View style={ui.wrap}>
        <Button label={saved ? "Replace key" : "Save key"} disabled={busy || saved === undefined || !key.trim()} onPress={() => void change(false)} />
        {saved && <Button label="Remove key" disabled={busy} variant="danger" onPress={() =>
          Alert.alert("Remove key?", "Chat history stays on this phone.", [
            { text: "Cancel" }, { text: "Remove", onPress: () => void change(true) },
          ])} />}
      </View>
      <Text style={ui.muted}>{model} · {privacy}</Text>
      {saved && <Button label="Open assistant" variant="secondary" disabled={busy} onPress={chat} />}
    </Section>
  </ScrollView>;
}

const neon = { sky: "#090e1e", surface: "#141e34", line: "#293653", white: "#f0f5ff",
  muted: "#a6b5d1", mint: "#55f5ca", blue: "#61caff", violet: "#b69aff" };
const prompts = [
  ["stats-chart-outline", "How much did I spend this month?", neon.mint],
  ["wallet-outline", "Show my account balances", neon.blue],
  ["diamond-outline", "What’s my gold worth?", neon.violet],
] as const;

function Waveform({ compact = false }: { compact?: boolean }) {
  const heights = compact ? [5, 12, 20, 9, 15, 26, 18, 8, 13, 6] : [4, 7, 12, 8, 5, 14, 26, 34, 20, 10, 21, 43, 67, 48, 24, 15, 33, 61, 86, 72,
    46, 23, 12, 26, 51, 63, 45, 28, 12, 8, 17, 26, 19, 10, 5, 9, 6, 4];
  const colors = ["#4bebb9", "#52ffdf", "#51eefa", "#57cdff", "#6ca9ff", "#9388ff", "#b58aff", "#d09bff"];
  return <View style={compact ? chat.smallWave : chat.wave} accessible={false}>
    {heights.map((height, i) => {
      const tint = colors[Math.floor(i * colors.length / heights.length)];
      return <View key={i} style={{ width: compact ? 2 : 3, borderRadius: 2, height, backgroundColor: tint,
        boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 9, color: tint + "85" }] }} />;
    })}
  </View>;
}

export function Assistant({ records, settings, save, back }: {
  records: EntryRecord[]; settings: () => void; save: (value: Entry) => Promise<void>; back: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [ready, setReady] = useState<boolean>();
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Entry>();
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    void Promise.all([SecureStore.getItemAsync(secret), Storage.getItem(history)]).then(([key, data]) => {
      if (data) setMessages(JSON.parse(data));
      setReady(!!key);
    }).catch(() => setError("Couldn’t load chat or secure storage. Reopen the assistant."));
    return () => active.current?.abort();
  }, []);

  function remember(next: Message[]) {
    const recent = next.slice(-40);
    setMessages(recent);
    try {
      if (recent.length) Storage.setItemSync(history, JSON.stringify(recent));
      else Storage.removeItemSync(history);
    } catch { setError("Couldn’t update chat history on this phone."); }
  }

  async function send() {
    const prompt = text.trim();
    if (!ready || !prompt || draft || active.current) return;
    if (/sk-[A-Za-z0-9_-]{16,}/.test(prompt)) {
      setError("Enter API keys in Settings only.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setBusy(true);
    Keyboard.dismiss();
    const next: Message[] = [...messages, { role: "user", content: prompt }];
    setMessages(next);
    setText("");
    try {
      const key = await SecureStore.getItemAsync(secret);
      if (!key) throw new ChatError("Add your key in Settings.");
      const result = await ask(key, next, records, controller.signal);
      if (controller.signal.aborted) return;
      remember([...next, { role: "assistant", content: result.content }]);
      setDraft(result.draft);
    } catch (e) {
      setMessages(messages);
      setText(prompt);
      if (!controller.signal.aborted) setError(e instanceof ChatError ? e.message : "Couldn’t get a reply. Check your connection and try again.");
    } finally { active.current = null; setBusy(false); }
  }

  const canSend = ready && !!text.trim() && !draft;
  function clear() {
    Alert.alert("Clear chat?", "This removes the conversation and any unsaved draft from this phone.", [
      { text: "Cancel" }, { text: "Clear", onPress: () => { setDraft(undefined); setError(""); remember([]); } },
    ]);
  }

  return <SafeAreaView style={chat.screen}>
    <StatusBar barStyle="light-content" />
    <View style={chat.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to More" onPress={back} style={chat.control}>
        <Ionicons name="arrow-back" size={23} color={neon.white} />
      </Pressable>
      {!!messages.length && <Waveform compact />}
      <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[chat.title, ui.fill]}>Saddlebag</Text>
      {!!messages.length && <Pressable accessibilityRole="button" accessibilityLabel="Clear chat" disabled={busy}
        onPress={clear} style={chat.control}>
        <Ionicons name="trash-outline" size={20} color={busy ? neon.line : neon.muted} />
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel="Settings" disabled={busy} onPress={settings} style={chat.control}>
        <Ionicons name="settings-outline" size={22} color={busy ? neon.line : neon.white} />
      </Pressable>
    </View>
    <ScrollView ref={scroll} style={ui.fill} contentContainerStyle={chat.thread}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onContentSizeChange={() => { if (messages.length) scroll.current?.scrollToEnd(); }}>
      {!messages.length && <View style={chat.welcome}>
        <Waveform />
        <Text style={chat.headline}>Ask your ledger</Text>
        <Text style={chat.intro}>{ready === false ? "Connect your OpenAI key to ask about spending, balances and gold." :
          "Explore your finances or draft a new entry."}</Text>
        {ready === false ? <Pressable accessibilityRole="button" onPress={settings} style={chat.primary}>
          <Ionicons name="key-outline" size={19} color={neon.sky} />
          <Text style={chat.action}>Add API key in Settings</Text>
        </Pressable> : ready ? <View style={chat.prompts}>
          {prompts.map(([icon, question, tint]) => <Pressable key={question} accessibilityRole="button"
            onPress={() => { setText(question); input.current?.focus(); }}
            style={({ pressed }) => [chat.prompt, pressed && { backgroundColor: neon.line }]}>
            <Ionicons name={icon} size={20} color={tint} />
            <Text style={[chat.question, ui.fill]}>{question}</Text>
            <Ionicons name="arrow-up-outline" size={18} color={neon.muted} style={{ transform: [{ rotate: "45deg" }] }} />
          </Pressable>)}
        </View> : !error && <ActivityIndicator color={neon.mint} />}
      </View>}
      {messages.map((m, i) => m.role === "user" ?
        <View key={i} style={chat.bubble}><Text selectable style={chat.message}>{m.content}</Text></View> :
        <View key={i} style={chat.reply}>
          <Ionicons name="sparkles" size={17} color={neon.mint} style={{ marginTop: 4 }} />
          <Text selectable style={[chat.message, ui.fill]}>{m.content}</Text>
        </View>)}
      {busy && <View style={ui.row}><ActivityIndicator color={neon.mint} size="small" />
        <Text style={chat.question}>Working…</Text></View>}
      {draft && <View style={ui.wrap}>
        <Pressable accessibilityRole="button" onPress={() => setReview(true)} style={chat.primary}>
          <Text style={chat.action}>Review draft</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setDraft(undefined)} style={chat.secondary}>
          <Text style={chat.question}>Discard</Text>
        </Pressable>
      </View>}
    </ScrollView>
    <View style={chat.footer}>
      {!!error && <Text accessibilityLiveRegion="polite" style={chat.error}>{error}</Text>}
      <View style={[chat.composer, focused && { borderColor: neon.mint }]}>
        <TextInput ref={input} accessibilityLabel="Message" value={text} onChangeText={setText} maxLength={2000}
          placeholder={ready === false ? "Add a key to start chatting" : draft ? "Review or discard your draft" : "Ask Saddlebag…"}
          placeholderTextColor={neon.muted} selectionColor={neon.mint} editable={ready === true && !busy && !draft}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={chat.input}
          multiline submitBehavior="submit" returnKeyType="send" onSubmitEditing={() => void send()} />
        <Pressable accessibilityRole="button" accessibilityLabel={busy ? "Stop" : "Send"} disabled={!busy && !canSend}
          onPress={() => busy ? active.current?.abort() : void send()}
          style={[chat.send, !canSend && !busy && { backgroundColor: "#153e46" }]}>
          <Ionicons name={busy ? "stop" : "arrow-up"} size={busy ? 18 : 24} color={canSend || busy ? neon.sky : neon.mint} />
        </Pressable>
      </View>
      <Text style={chat.notice}>OpenAI receives recent chat and requested ledger details. API charges apply.</Text>
    </View>
    {review && draft && <Editor request={{ kind: draft.kind, draft }} saving={busy} close={() => setReview(false)}
      remove={() => {}} save={async value => {
        setBusy(true);
        try {
          await save(value);
          setReview(false);
          setDraft(undefined);
          remember([...messages, { role: "assistant", content: "Entry saved on this phone." }]);
        } finally { setBusy(false); }
      }} />}
  </SafeAreaView>;
}

const chat = StyleSheet.create({
  screen: { flex: 1, backgroundColor: neon.sky },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 6, gap: 4 },
  control: { height: 46, width: 46, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 19, fontWeight: "700", color: neon.white, letterSpacing: -0.5 },
  thread: { flexGrow: 1, paddingHorizontal: 20, paddingVertical: 18, gap: 20 },
  welcome: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingVertical: 12 },
  wave: { flexDirection: "row", alignItems: "center", gap: 3, marginBottom: 27 },
  smallWave: { flexDirection: "row", alignItems: "center", gap: 2, marginRight: 6 },
  headline: { fontWeight: "700", fontSize: 32, letterSpacing: -1.1, textAlign: "center", color: neon.white },
  intro: { fontSize: 15, lineHeight: 22, textAlign: "center", color: neon.muted, marginTop: 7, marginBottom: 29, maxWidth: 320 },
  prompts: { width: "100%", maxWidth: 440, gap: 9 },
  prompt: { flexDirection: "row", gap: 12, alignItems: "center", backgroundColor: neon.surface, paddingHorizontal: 15,
    minHeight: 55, paddingVertical: 13, borderRadius: 16 },
  question: { fontSize: 14, lineHeight: 20, fontWeight: "500", color: neon.white },
  primary: { flexDirection: "row", gap: 9, alignItems: "center", justifyContent: "center", minHeight: 48,
    backgroundColor: neon.mint, paddingHorizontal: 20, borderRadius: 24 },
  action: { fontSize: 15, fontWeight: "700", color: neon.sky },
  secondary: { justifyContent: "center", paddingHorizontal: 14, minHeight: 48 },
  bubble: { maxWidth: "88%", alignSelf: "flex-end", backgroundColor: "#292952", borderRadius: 21,
    borderWidth: 1, borderColor: "#7666cc", boxShadow: "0 2px 14px #9074ff20",
    borderBottomRightRadius: 5, paddingVertical: 11, paddingHorizontal: 16 },
  reply: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  message: { color: neon.white, fontSize: 16, lineHeight: 25 },
  footer: { paddingHorizontal: 14, paddingBottom: 10, paddingTop: 6, gap: 9 },
  composer: { flexDirection: "row", alignItems: "flex-end", borderRadius: 29, backgroundColor: neon.surface,
    padding: 6, paddingLeft: 19, gap: 8, borderWidth: 1, borderColor: "#328b91", boxShadow: "0 0 16px #36edda18" },
  input: { flex: 1, minHeight: 44, maxHeight: 116, padding: 0, paddingVertical: 10, fontSize: 16, color: neon.white },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: neon.mint, alignItems: "center", justifyContent: "center" },
  notice: { textAlign: "center", fontSize: 11, lineHeight: 16, color: neon.muted, paddingHorizontal: 10 },
  error: { fontSize: 14, color: "#ffabb8" },
});
