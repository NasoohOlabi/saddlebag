import * as SecureStore from "expo-secure-store";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, Keyboard, ScrollView, Text, View } from "react-native";
import { ask, ChatError, model, type Message } from "./agent.ts";
import { Editor } from "./editor.tsx";
import type { Entry, EntryRecord } from "./ledger.ts";
import { Button, color, Field, Section, ui } from "./ui.tsx";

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

export function Assistant({ records, settings, save }: {
  records: EntryRecord[]; settings: () => void; save: (value: Entry) => Promise<void>;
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

  return <View style={[ui.fill, { paddingHorizontal: 14, paddingBottom: 8, gap: 8 }]}>
    <View style={ui.between}>
      <Button label="Settings" variant="secondary" disabled={busy} onPress={settings} />
      {!!messages.length && <Button label="Clear chat" variant="secondary" disabled={busy} onPress={() =>
        Alert.alert("Clear chat?", "This removes the conversation and any unsaved draft from this phone.", [
          { text: "Cancel" }, { text: "Clear", onPress: () => { setDraft(undefined); setError(""); remember([]); } },
        ])} />}
    </View>
    <ScrollView ref={scroll} style={ui.fill} contentContainerStyle={{ gap: 10, paddingVertical: 6 }}
      keyboardShouldPersistTaps="handled" onContentSizeChange={() => scroll.current?.scrollToEnd()}>
      {!messages.length && <Section title="Ask about your ledger">
        <Text style={ui.body}>Check spending, compare accounts or draft an entry for review.</Text>
        {ready === false ? <Button label="Add API key in Settings" onPress={settings} /> :
          ["How much did I spend this month?", "What’s my gold worth?"].map(q =>
            <Button key={q} label={q} variant="secondary" onPress={() => setText(q)} />)}
      </Section>}
      {messages.map((m, i) => <View key={i} style={{ maxWidth: "94%", padding: 12, borderRadius: 16,
        alignSelf: m.role === "user" ? "flex-end" : "flex-start", backgroundColor: m.role === "user" ? color.mint : color.paper }}>
        <Text selectable style={ui.body}>{m.content}</Text>
      </View>)}
      {busy && <Text style={ui.muted}>Working…</Text>}
      {draft && <View style={ui.wrap}>
        <Button label="Review draft" onPress={() => setReview(true)} />
        <Button label="Discard" variant="secondary" onPress={() => setDraft(undefined)} />
      </View>}
    </ScrollView>
    {!!error && <Text style={ui.error}>{error}</Text>}
    <Text style={ui.muted}>{privacy}</Text>
    <View style={ui.row}>
      <View style={ui.fill}><Field label="Message" value={text} onChangeText={setText} maxLength={2000}
        placeholder="Ask Saddlebag…" editable={ready === true && !busy && !draft} onSubmitEditing={() => void send()} /></View>
      {busy ? <Button label="Stop" variant="secondary" onPress={() => active.current?.abort()} /> :
        <Button label="Send" disabled={!ready || !text.trim() || !!draft} onPress={() => void send()} />}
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
  </View>;
}
