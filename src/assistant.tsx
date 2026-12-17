import * as SecureStore from "expo-secure-store";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ask, ChatError, model, reviewMessage, type Message } from "./agent.ts";
import { defaultOcrModel, listOcrModels, ocrModelKey } from "./scratch-ai.ts";
import { Editor } from "./editor.tsx";
import { DeviceSettings } from "./device.tsx";
import type { Entry, EntryRecord } from "./ledger.ts";
import { Button, color, Field, ui } from "./ui.tsx";

export const secret = "saddlebag.openai";
const history = "assistant.history";
const privacy = "When you send a message, OpenAI receives recent chat and requested ledger details. API charges apply.";

function OcrSettings({ hasKey }: { hasKey?: boolean }) {
  const [models, setModels] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [current, setCurrent] = useState<string>();
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void Storage.getItem(ocrModelKey).then(saved => {
      setCurrent(saved || defaultOcrModel);
      setValue(saved || defaultOcrModel);
    }).catch(() => setError("Could not load the OCR model. Reopen Settings to retry."));
  }, []);

  useEffect(() => {
    if (!open || !hasKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setNotice("");
    void SecureStore.getItemAsync(secret).then(async key => {
      if (!key || signal.aborted) return;
      const ids = await listOcrModels(key, signal);
      if (signal.aborted) return;
      setModels(ids);
      if (!ids.length) setNotice("No matching models found. Try a custom ID.");
    }).catch(error => {
      if (!signal.aborted) setNotice(error instanceof ChatError ? error.message : "Could not refresh models. Check your connection.");
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [open, hasKey, refresh]);

  async function save(next: string) {
    if (!/^[a-zA-Z0-9._:-]+$/.test(next) || /^sk-/i.test(next)) {
      setError("Enter a model ID, not an API key or URL.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (next === defaultOcrModel) await Storage.removeItem(ocrModelKey);
      else await Storage.setItem(ocrModelKey, next);
      setCurrent(next);
      setOpen(false);
      setValue(next);
      Keyboard.dismiss();
    } catch { setError("Could not save the OCR model. Try again."); }
    finally { setSaving(false); }
  }

  const disabled = saving || current === undefined;
  const choices = [...new Set([current ?? defaultOcrModel, ...models, defaultOcrModel])];
  return <View style={ui.stack}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={disabled}
      style={[ui.row, { minHeight: 52 }]} onPress={() => {
        setOpen(!open);
        setCustom(false);
        setValue("");
        setError("");
      }}>
      <Ionicons name="scan-outline" size={24} color={color.green} />
      <View style={ui.fill}>
        <Text style={ui.label}>Scratch OCR model</Text>
        <Text style={{ color: color.green, fontSize: 17, fontWeight: "600" }}>{current ?? "Loading..."}</Text>
      </View>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={color.green} />
    </Pressable>
    {open && <View style={ui.stack}>
      {hasKey ? <View style={ui.between}>
        <Text style={[ui.muted, ui.fill]}>{loading ? "Checking OpenAI models..." : "Suggested models for your key"}</Text>
        {loading ? <ActivityIndicator color={color.green} /> :
          <Button label="Refresh" variant="secondary" onPress={() => setRefresh(n => n + 1)} />}
      </View> : <Text style={ui.muted}>Add your OpenAI key below to load available models.</Text>}
      {!!notice && <Text style={ui.muted}>{notice}</Text>}
      <View accessibilityRole="radiogroup">
        {[...choices, ""].map(id => {
          const checked = custom ? !id : current === id;
          return <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked }}
            disabled={saving} onPress={() => {
              if (id) void save(id);
              else setCustom(true);
            }} style={[ui.row, { minHeight: 48, paddingHorizontal: 10, borderRadius: 10,
              backgroundColor: checked ? color.mint : "transparent" }]}>
            <Ionicons name={checked ? "radio-button-on" : "radio-button-off"} size={20} color={color.green} />
            <Text style={[ui.label, ui.fill]}>{id || "Custom model"}</Text>
            {id === defaultOcrModel && <Text style={ui.muted}>Default</Text>}
          </Pressable>;
        })}
      </View>
      {custom && <>
        <Field label="OpenAI model ID" value={value} onChangeText={setValue} editable={!disabled}
          autoCorrect={false} autoComplete="off" maxLength={200} placeholder={defaultOcrModel} />
        <Button label="Save model" disabled={disabled || !value.trim()} onPress={() => void save(value.trim())} />
      </>}
      <Text style={ui.muted}>Suggestions use model names. Your saved model and the default stay visible even if unavailable. Costs vary.</Text>
    </View>}
    {!!error && <Text style={ui.error}>{error}</Text>}
  </View>;
}

export function Settings() {
  const [keyRevision, setKeyRevision] = useState(0);
  const [manage, setManage] = useState(false);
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
      setKeyRevision(n => n + 1);
      setManage(false);
      Keyboard.dismiss();
    } catch { setError("Couldn’t update secure storage. Try again."); }
    finally { setBusy(false); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 14, gap: 14 }}>
    <View style={ui.section}>
      <OcrSettings key={keyRevision} hasKey={saved} />
      <View style={ui.divider} />
      <Pressable style={[ui.row, { minHeight: 48 }]} accessibilityRole="button"
        accessibilityState={{ expanded: manage }} disabled={busy || saved === undefined}
        onPress={() => { setManage(!manage); setKey(""); setError(""); }}>
        <Ionicons name="key-outline" size={23} color={color.green} />
        <View style={ui.fill}>
          <Text style={ui.label}>OpenAI API key</Text>
          <Text style={ui.muted}>{saved === undefined ? "Checking..." : saved ? "Saved on this phone" : "Add a key for Scratch and chat"}</Text>
        </View>
        <Ionicons name={manage ? "chevron-up" : "chevron-down"} size={20} color={color.muted} />
      </Pressable>
      {manage && <>
      <Text style={ui.muted}>Your key is encrypted on this device and excluded from ledger backups. Use a dedicated, restricted key.</Text>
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
      </>}
    </View>
    <DeviceSettings />
    <Text style={[ui.muted, { paddingHorizontal: 6 }]}>Chat uses {model}. {privacy}</Text>
  </ScrollView>;
}

const prompts = [
  ["stats-chart-outline", "How much did I spend this month?"],
  ["wallet-outline", "Show my account balances"],
  ["diamond-outline", "Compare my gold value with its cost"],
] as const;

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

  return <KeyboardAvoidingView style={chat.screen} behavior="padding">
  <SafeAreaView style={ui.fill}>
    <StatusBar barStyle="dark-content" />
    <View style={chat.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to ledger" onPress={back} style={chat.control}>
        <Ionicons name="arrow-back" size={23} color={color.ink} />
      </Pressable>
      <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[chat.title, ui.fill]}>Assistant</Text>
      {!!messages.length && <Pressable accessibilityRole="button" accessibilityLabel="Clear chat" disabled={busy}
        onPress={clear} style={chat.control}>
        <Ionicons name="trash-outline" size={20} color={busy ? color.line : color.muted} />
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel="Settings" disabled={busy} onPress={settings} style={chat.control}>
        <Ionicons name="settings-outline" size={22} color={busy ? color.line : color.ink} />
      </Pressable>
    </View>
    <ScrollView ref={scroll} style={ui.fill} contentContainerStyle={chat.thread}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onContentSizeChange={() => { if (messages.length) scroll.current?.scrollToEnd(); }}>
      {!messages.length && <View style={chat.welcome}>
        <View style={chat.emblem}><Ionicons name="chatbubble-ellipses" size={24} color={color.green} /></View>
        <Text style={chat.headline}>How can I help?</Text>
        <Text style={chat.intro}>{ready === false ? "Connect your OpenAI key to ask about spending, balances and gold." :
          "Explore your finances or draft a new entry."}</Text>
        {ready === false ? <Pressable accessibilityRole="button" onPress={settings} style={chat.primary}>
          <Ionicons name="key-outline" size={19} color={color.paper} />
          <Text style={chat.action}>Add API key in Settings</Text>
        </Pressable> : ready ? <View style={chat.prompts}>
          {prompts.map(([icon, question]) => <Pressable key={question} accessibilityRole="button"
            onPress={() => { setText(question); input.current?.focus(); }}
            style={({ pressed }) => [chat.prompt, pressed && { backgroundColor: color.line }]}>
            <Ionicons name={icon} size={20} color={color.green} />
            <Text style={[chat.question, ui.fill]}>{question}</Text>
            <Ionicons name="chevron-forward" size={18} color={color.muted} />
          </Pressable>)}
        </View> : !error && <ActivityIndicator color={color.green} />}
      </View>}
      {messages.map((m, i) => m.role === "user" ?
        <View key={i} style={chat.bubble}><Text selectable style={[chat.message, { color: color.paper }]}>{m.content}</Text></View> :
        <View key={i} style={chat.reply}>
          <Ionicons name="sparkles" size={17} color={color.green} style={{ marginTop: 4 }} />
          <Text selectable style={[chat.message, ui.fill]}>{m.content}</Text>
        </View>)}
      {busy && <View style={ui.row}><ActivityIndicator color={color.green} size="small" />
        <Text style={chat.question}>Working…</Text></View>}
      {draft && <View style={ui.wrap}>
        <Pressable accessibilityRole="button" onPress={() => setReview(true)} style={chat.primary}>
          <Text style={chat.action}>Review draft</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => {
          setDraft(undefined);
          remember([...messages, reviewMessage("discarded")]);
        }} style={chat.secondary}>
          <Text style={chat.question}>Discard</Text>
        </Pressable>
      </View>}
    </ScrollView>
    <View style={chat.footer}>
      {!!error && <Text accessibilityLiveRegion="polite" style={chat.error}>{error}</Text>}
      <View style={[chat.composer, focused && { borderColor: color.green }]}>
        <TextInput ref={input} accessibilityLabel="Message" value={text} onChangeText={setText} maxLength={2000}
          placeholder={ready === false ? "Add a key to start chatting" : draft ? "Review or discard your draft" : "Ask Saddlebag…"}
          placeholderTextColor={color.muted} selectionColor={color.mint} cursorColor={color.green} editable={ready === true && !busy && !draft}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={chat.input}
          multiline submitBehavior="submit" returnKeyType="send" onSubmitEditing={() => void send()} />
        <Pressable accessibilityRole="button" hitSlop={6} accessibilityLabel={busy ? "Stop" : "Send"} disabled={!busy && !canSend}
          onPress={() => busy ? active.current?.abort() : void send()}
          style={[chat.send, !canSend && !busy && { backgroundColor: color.mint }]}>
          <Ionicons name={busy ? "stop" : "arrow-up"} size={busy ? 18 : 24} color={canSend || busy ? color.paper : color.green} />
        </Pressable>
      </View>
      <Text style={chat.notice}>OpenAI receives recent chat and requested ledger details. API charges apply.</Text>
    </View>
    {review && draft && <Editor records={records} request={{ kind: draft.kind, draft }} saving={busy} close={() => setReview(false)}
      remove={() => {}} save={async value => {
        setBusy(true);
        try {
          await save(value);
          setReview(false);
          setDraft(undefined);
          remember([...messages, reviewMessage("saved")]);
        } finally { setBusy(false); }
      }} />}
  </SafeAreaView>
  </KeyboardAvoidingView>;
}

const chat = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, backgroundColor: color.background },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, height: 56, gap: 4 },
  control: { height: 48, width: 48, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 21, fontWeight: "700", color: color.ink, letterSpacing: -0.5 },
  thread: { flexGrow: 1, padding: 16, gap: 12 },
  welcome: { alignItems: "center", paddingTop: 16 },
  emblem: { width: 48, height: 48, borderRadius: 24, backgroundColor: color.mint, alignItems: "center",
    justifyContent: "center", marginBottom: 14 },
  headline: { fontWeight: "700", fontSize: 27, letterSpacing: -0.65, textAlign: "center", color: color.ink },
  intro: { ...ui.body, textAlign: "center", color: color.muted, marginTop: 7, marginBottom: 24, maxWidth: 320 },
  prompts: { width: "100%", maxWidth: 440, gap: 10 },
  prompt: { ...ui.row, backgroundColor: color.paper, paddingHorizontal: 15, borderWidth: 1,
    borderColor: color.mint, minHeight: 55, paddingVertical: 13, borderRadius: 16 },
  question: { ...ui.body, fontWeight: "500" },
  primary: { ...ui.row, justifyContent: "center", minHeight: 48, backgroundColor: color.green, paddingHorizontal: 20, borderRadius: 24 },
  action: { fontSize: 15, fontWeight: "700", color: color.paper },
  secondary: { justifyContent: "center", paddingHorizontal: 14, minHeight: 48 },
  bubble: { maxWidth: "80%", alignSelf: "flex-end", backgroundColor: color.green, borderRadius: 16,
    borderBottomEndRadius: 4, paddingVertical: 10, paddingHorizontal: 12 },
  reply: { ...ui.row, alignSelf: "flex-start", alignItems: "flex-start", backgroundColor: color.paper,
    borderWidth: 1, borderColor: color.mint, borderRadius: 16, padding: 14 },
  message: { color: color.ink, fontSize: 16, lineHeight: 24, fontVariant: ["tabular-nums"] },
  footer: { paddingHorizontal: 12, paddingBottom: 10, paddingTop: 6, gap: 8 },
  composer: { flexDirection: "row", alignItems: "flex-end", borderRadius: 25, backgroundColor: color.paper,
    paddingRight: 6, paddingLeft: 17, gap: 8, borderWidth: 1, borderColor: color.mint, elevation: 2 },
  input: { flex: 1, minHeight: 48, maxHeight: 108, padding: 0, paddingVertical: 11, fontSize: 16, color: color.ink },
  send: { width: 36, height: 36, marginVertical: 6, borderRadius: 18, backgroundColor: color.green,
    alignItems: "center", justifyContent: "center" },
  notice: { textAlign: "center", fontSize: 12, lineHeight: 16, color: color.muted, paddingHorizontal: 10 },
  error: ui.error,
});
