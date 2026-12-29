import { randomUUID } from "expo-crypto";
import { describe, localDrafts, matchingEntry, restoreChat } from "./chat-drafts.ts";
import { today } from "./format.ts";
import { accessToken } from "./kestrel.ts";
import { useSignedIn } from "./sign-in.ts";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ask, ChatError, reviewMessage, type Message } from "./agent.ts";
import { Attachments, forgetMedia, readPhoto, useCapture } from "./capture.tsx";
import { parseScratch, ocrModelKey } from "./scratch-ai.ts";
import { Editor } from "./editor.tsx";
import { readPreferences } from "./preferences.ts";
import type { EntryRecord } from "./ledger.ts";
import { Button, color, ui } from "./ui.tsx";


const history = "assistant.history";

const prompts = [
  ["stats-chart-outline", "How much did I spend this month?"],
  ["wallet-outline", "Show my account balances"],
  ["diamond-outline", "Compare my gold value with its cost"],
] as const;

export function Assistant({ records, initialText, settings, save, back }: {
  records: EntryRecord[]; initialText: string; settings: (text: string) => void; save: (rows: EntryRecord[]) => Promise<void>; back: () => void;
}) {
  const [initial] = useState(() => {
    try { return { ...restoreChat(Storage.getItemSync(history), records), error: "" }; }
    catch { return { messages: [], drafts: [], error: "Could not load chat. Reopen the assistant." }; }
  });
  const [messages, setMessages] = useState(initial.messages);
  const ready = useSignedIn();
  const [text, setText] = useState(initialText);
  const [drafts, setDrafts] = useState(initial.drafts);
  const [editing, setEditing] = useState<EntryRecord>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initial.error);
  const capture = useCapture(words => setText(value => [value.trim(), words].filter(Boolean).join(" ")), setError);
  const capturing = capture.listening || capture.picking;
  const active = useRef<AbortController | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => () => active.current?.abort(), []);

  function remember(next: Message[], rows = drafts) {
    const recent = next.slice(-40);
    setMessages(recent);
    setDrafts(rows);
    try {
      if (recent.length || rows.length) Storage.setItemSync(history, JSON.stringify({ messages: recent, drafts: rows }));
      else Storage.removeItemSync(history);
      for (const old of messages) if (!recent.includes(old)) forgetMedia(old);
    } catch { setError("Could not update chat history on this phone."); }
  }

  async function commit() {
    if (busy || !drafts.length) return;
    setBusy(true);
    setError("");
    try {
      await save(drafts);
      const event = reviewMessage("saved");
      remember([...messages,
        { ...event, content: "Saved on this phone\n" + drafts.map(d => describe(d.entry)).join("\n") }], []);
    } catch { setError("Could not save all entries. Your drafts are still here. Try again."); }
    finally { setBusy(false); }
  }

  async function send() {
    const prompt = text.trim();
    if (!canSend || busy || active.current) return;
    if (/sk-[A-Za-z0-9_-]{16,}/.test(prompt)) {
      setError("Never share API keys in chat.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setBusy(true);
    Keyboard.dismiss();
    const message: Message = { role: "user", content: prompt, date: today(), ...capture.media };
    let next = [...messages, message];
    setMessages(next);
    setText("");
    try {
      let result = localDrafts(next, records, drafts);
      if (!result) {
        const token = accessToken();
        if (!token) throw new ChatError("Sign in to Kestrel in Settings.");
        if (message.photo) {
          const image = await readPhoto(message.photo);
          const { transcript } = await parseScratch(token, { text: "", created: today() }, [image],
            controller.signal, { ocrModel: Storage.getItemSync(ocrModelKey) });
          if (controller.signal.aborted) throw new Error("Cancelled");
          if (!transcript.trim()) throw new ChatError("No readable text. Try a clearer photo.");
          next = [...messages, { ...message, receipt: transcript }];
        }
        const reply = await ask(token, next, records, controller.signal, fetch, readPreferences(), drafts);
        result = { content: reply.content, entries: reply.entries ?? [] };
      }
      if (controller.signal.aborted) throw new Error("Cancelled");
      const rows = [...drafts];
      const skipped: string[] = [];
      for (const entry of result.entries) {
        if ([...records, ...rows].some(r => matchingEntry(entry, r.entry))) skipped.push(describe(entry));
        else rows.push({ id: randomUUID(), entry });
      }
      const content = skipped.length ? "Already recorded or pending:\n" + skipped.join("\n") : result.content;
      capture.sent();
      remember([...next, { role: "assistant", content }], rows);
    } catch (e) {
      setMessages(messages);
      setText(prompt);
      if (!controller.signal.aborted) setError(e instanceof ChatError ? e.message : "Couldn’t get a reply. Check your connection and try again.");
    } finally { active.current = null; setBusy(false); }
  }

  const canSend = !initial.error && !capturing && (!!text.trim() || !!capture.media.photo);
  function clear() {
    Alert.alert("Clear chat?", "This removes the conversation and any unsaved draft from this phone.", [
      { text: "Cancel" }, { text: "Clear", onPress: () => { setError(""); remember([], []); } },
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
      <Pressable accessibilityRole="button" accessibilityLabel="Settings" disabled={busy || capturing} onPress={() => settings(text)} style={chat.control}>
        <Ionicons name="settings-outline" size={22} color={busy || capturing ? color.line : color.ink} />
      </Pressable>
    </View>
    <ScrollView ref={scroll} style={ui.fill} contentContainerStyle={chat.thread}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onContentSizeChange={() => { if (messages.length) scroll.current?.scrollToEnd(); }}>
      {!messages.length && <View style={chat.welcome}>
        <View style={chat.emblem}><Ionicons name="chatbubble-ellipses" size={24} color={color.green} /></View>
        <Text style={chat.headline}>How can I help?</Text>
        <Text style={chat.intro}>{ready === false ? "Sign in to Kestrel to ask about spending, balances and gold." :
          "Explore your finances or draft a new entry."}</Text>
        {ready === false ? <Pressable accessibilityRole="button" onPress={() => settings(text)} style={chat.primary}>
          <Ionicons name="key-outline" size={19} color={color.paper} />
          <Text style={chat.action}>Sign in via Settings</Text>
        </Pressable> : <View style={chat.prompts}>
          {prompts.map(([icon, question]) => <Pressable key={question} accessibilityRole="button"
            disabled={busy || capturing} onPress={() => { setText(question); input.current?.focus(); }}
            style={({ pressed }) => [chat.prompt, pressed && { backgroundColor: color.line }]}>
            <Ionicons name={icon} size={20} color={color.green} />
            <Text style={[chat.question, ui.fill]}>{question}</Text>
            <Ionicons name="chevron-forward" size={18} color={color.muted} />
          </Pressable>)}
        </View>}
      </View>}
      {messages.map((m, i) => m.role === "user" ?
        <View key={i} style={chat.bubble}>
          <Attachments media={m} />
          <Text selectable style={[chat.message, { color: color.paper }]}>{m.content || "Photo"}</Text>
          {m.receipt && <Text selectable numberOfLines={4} style={{ color: color.mint }}>{m.receipt}</Text>}
        </View> :
        <View key={i} style={chat.reply}>
          <Ionicons name="sparkles" size={17} color={color.green} style={{ marginTop: 4 }} />
          <Text selectable style={[chat.message, ui.fill]}>{m.content}</Text>
        </View>)}
      {busy && <View style={ui.row}><ActivityIndicator color={color.green} size="small" />
        <Text style={chat.question}>Working…</Text></View>}
      {drafts.length > 0 && <View style={ui.section}>
        <Text style={ui.label}>Review drafts ({drafts.length})</Text>
        {drafts.map(row => <View key={row.id}>
          <Text style={ui.body}>{describe(row.entry)}</Text>
          <View style={ui.wrap}>
            <Button label="Edit" variant="secondary" disabled={busy} onPress={() => setEditing(row)} />
            <Button label="Discard" variant="secondary" disabled={busy} onPress={() => {
              remember([...messages, reviewMessage("discarded")], drafts.filter(d => d.id !== row.id));
            }} />
          </View>
        </View>)}
        <Button label={`Save all (${drafts.length})`} disabled={busy} onPress={() => void commit()} />
      </View>}
    </ScrollView>
    <View style={chat.footer}>
      {!!error && <Text accessibilityLiveRegion="polite" style={ui.error}>{error}</Text>}
      {!busy && <Attachments media={capture.media} remove={capture.remove} />}
      {capture.listening && <Text style={ui.label} numberOfLines={2}>{capture.partial || "Listening..."}</Text>}
      <View style={[chat.composer, focused && { borderColor: color.green }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Attach photo" style={chat.tool}
          disabled={busy || capturing || !!capture.media.photo} onPress={capture.photo}>
          <Ionicons name="camera-outline" size={23} color={busy || capturing || capture.media.photo ? color.line : color.green} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={capture.listening ? "Stop listening" : capture.media.audio ? "Continue dictating" : "Voice message"}
          style={chat.tool} disabled={busy || capture.picking} onPress={capture.voice}>
          <Ionicons name={capture.listening ? "stop-circle" : "mic-outline"} size={23}
            color={busy || capture.picking ? color.line : color.green} />
        </Pressable>
        <TextInput ref={input} accessibilityLabel="Message" value={text} onChangeText={setText} maxLength={2000}
          placeholder="Message"
          placeholderTextColor={color.muted} selectionColor={color.mint} cursorColor={color.green} editable={!busy && !capturing}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={chat.input}
          multiline submitBehavior="submit" returnKeyType="send" onSubmitEditing={() => void send()} />
        <Pressable accessibilityRole="button" hitSlop={6} accessibilityLabel={busy ? "Stop" : "Send"} disabled={busy ? !active.current : !canSend}
          onPress={() => busy ? active.current?.abort() : void send()}
          style={[chat.send, !canSend && !busy && { backgroundColor: color.mint }]}>
          <Ionicons name={busy ? "stop" : "arrow-up"} size={busy ? 18 : 24} color={canSend || busy ? color.paper : color.green} />
        </Pressable>
      </View>
      <Text style={chat.notice}>Kestrel sends photos, chat and requested ledger details to OpenAI. API charges apply.</Text>
    </View>
    {editing && <Editor records={records} request={{ kind: editing.entry.kind, draft: editing.entry }}
      saving={busy} saveLabel="Update draft" close={() => setEditing(undefined)} remove={() => {}}
      save={async entry => {
        remember(messages, drafts.map(d => d.id === editing.id ? { ...d, entry } : d));
        setEditing(undefined);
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
  tool: { width: 40, height: 48, alignItems: "center", justifyContent: "center" },
  composer: { flexDirection: "row", alignItems: "flex-end", borderRadius: 25, backgroundColor: color.paper,
    paddingRight: 6, paddingLeft: 4, gap: 3, borderWidth: 1, borderColor: color.mint, elevation: 2 },
  input: { flex: 1, minHeight: 48, maxHeight: 108, padding: 0, paddingVertical: 11, fontSize: 16, color: color.ink },
  send: { width: 36, height: 36, marginVertical: 6, borderRadius: 18, backgroundColor: color.green,
    alignItems: "center", justifyContent: "center" },
  notice: { textAlign: "center", fontSize: 12, lineHeight: 16, color: color.muted, paddingHorizontal: 10 },
});
