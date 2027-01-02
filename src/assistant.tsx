import { begin, progress, startsReview, type Session } from "./recall.ts";
import { randomUUID } from "expo-crypto";
import { describe, localDrafts, matchingEntry, preferencesForSend, restoreChat, type Outgoing } from "./chat-drafts.ts";
import * as Network from "expo-network";
import { connectedRequest, OfflineError } from "./connection.ts";
import { today } from "./format.ts";
import { accessToken, forgetChatBase } from "./kestrel.ts";
import { useSignedIn } from "./sign-in.ts";
import Storage from "expo-sqlite/kv-store";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ask, ChatError, reviewMessage, type LookupRetry, type Message } from "./agent.ts";
import { Attachments, forgetMedia, readPhoto, useCapture, type Media } from "./capture.tsx";
import { parseScratch, ocrModelKey } from "./scratch-ai.ts";
import { Editor } from "./editor.tsx";
import { readPreferences } from "./preferences.ts";
import type { EntryRecord } from "./ledger.ts";
import { PaymentTimeline } from "./PaymentTimeline.tsx";
import { DraftReview } from "./DraftReview.tsx";
import { replyText } from "./reply-text.ts";
import { color, ui } from "./ui.tsx";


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
    catch { return { session: null, messages: [], drafts: [], outgoing: undefined, error: "Could not load chat. Reopen the assistant." }; }
  });
  const [messages, setMessages] = useState(initial.messages);
  const ready = useSignedIn();
  const outgoing = useRef(initial.outgoing);
  const [text, setText] = useState(initialText || initial.outgoing?.content || "");
  const [drafts, setDrafts] = useState(initial.drafts);
  const [session, setSession] = useState<Session | null>(() => initial.session === undefined &&
    initial.drafts.some(d => d.entry.kind === "balance" && d.entry.date === today())
    ? begin(records, today()) : initial.session ?? null);
  const [reviewing, setReviewing] = useState(false);
  const [editing, setEditing] = useState<EntryRecord>();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState(initial.error);
  const capture = useCapture(words => changeText([text.trim(), words].filter(Boolean).join(" ")), setError, outgoing);
  const capturing = capture.listening || capture.picking;
  const active = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const retry = useRef<{ key: string; token: string; records: EntryRecord[]; reads: LookupRetry } | undefined>(undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => () => active.current?.abort(), []);

  function persist(recent: Message[], rows: EntryRecord[], attempt?: Outgoing, mode = session) {
    try {
      if (recent.length || rows.length || attempt || mode)
        Storage.setItemSync(history, JSON.stringify({ messages: recent, drafts: rows, outgoing: attempt, session: mode }));
      else Storage.removeItemSync(history);
      outgoing.current = attempt;
    } catch { throw new ChatError("Could not update chat history on this phone."); }
  }

  function remember(next: Message[], rows = drafts, finish = false, mode = session) {
    const recent = next.slice(-40);
    retry.current = undefined;
    persist(recent, rows, finish ? undefined : outgoing.current, mode);
    setSession(mode);
    setMessages(recent);
    setDrafts(rows);
    for (const old of messages) if (!recent.includes(old)) forgetMedia(old);
  }

  function editChat(next: Message[], rows: EntryRecord[]) {
    try { remember(next, rows); }
    catch { setError("Could not update chat history on this phone."); }
  }

  // Only persist what the user submitted. Editing or removing an attachment
  // must not bring the previous text or a deleted receipt back after restart.
  function reviseAttempt(patch: Partial<Outgoing>) {
    if (!outgoing.current) return true;
    const changed = { ...outgoing.current, ...patch, preferences: null };
    try {
      persist(messages, drafts, changed.content || changed.photo ? changed : undefined);
      retry.current = undefined;
      return true;
    } catch { setError("Could not update chat history on this phone."); return false; }
  }

  function changeText(value: string) {
    if (outgoing.current?.content && value !== outgoing.current.content) reviseAttempt({ content: "" });
    setText(value);
  }

  function removeAttachment(key: keyof Media) {
    if (reviseAttempt(key === "photo" ? { photo: undefined, receipt: undefined } : { audio: undefined }))
      capture.remove(key);
  }

  async function commit() {
    if (busy || active.current || saving.current || !drafts.length) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await save(drafts);
      const event = reviewMessage("saved");
      remember([...messages,
        { ...event, content: "Saved on this phone\n" + drafts.map(d => describe(d.entry)).join("\n") }], []);
    } catch (e) {
      if (e instanceof ChatError) {
        setDrafts([]);
        setError("Entries saved. Reopen the assistant to refresh chat history.");
      } else setError("Could not save all entries. Your drafts are still here. Try again.");
    } finally { saving.current = false; setBusy(false); }
  }

  async function send() {
    const prompt = text.trim();
    if (!canSend || busy || active.current || saving.current) return;
    if (/sk-[A-Za-z0-9_-]{16,}/.test(prompt)) {
      setError("Never share API keys in chat.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setBusy(true);
    Keyboard.dismiss();
    let message: Outgoing = { role: "user", content: prompt, date: today(), ...capture.media };
    if (message.photo && message.photo === outgoing.current?.photo) message.receipt = outgoing.current.receipt;
    let next = [...messages, message];
    setReviewing(false);
    setMessages(next);
    setText("");
    try {
      const review = session ?? (startsReview(prompt) ? begin(records, today()) : null);
      let result = review ? undefined : localDrafts(next, records, drafts);
      if (!result) {
        // A single atomic snapshot owns the pending message until its answer
        // and any *unapproved* drafts replace it. Reopening never auto-sends.
        const preferences = preferencesForSend(message, outgoing.current, readPreferences());
        persist(messages, drafts, { ...message, preferences });
        const token = accessToken();
        if (!token) throw new ChatError("Sign in to Kestrel in Settings.");
        const request = connectedRequest(Network, controller.signal, setWaiting);
        if (message.photo && !message.receipt) {
          setReading(true);
          const image = await readPhoto(message.photo, controller.signal);
          const { transcript } = await parseScratch(token, { text: "", created: message.date }, [image],
            controller.signal, { request, ocrModel: Storage.getItemSync(ocrModelKey), transcriptOnly: true });
          if (controller.signal.aborted) throw new Error("Cancelled");
          if (!transcript.trim()) throw new ChatError("No readable text. Try a clearer photo.");
          message = { ...message, receipt: transcript };
          persist(messages, drafts, { ...message, preferences });
          next = [...messages, message];
          setMessages(next);
          setReading(false);
        }
        const key = JSON.stringify([message, preferences, review]);
        if (retry.current?.key !== key || retry.current.token !== token || retry.current.records !== records)
          retry.current = { key, token, records, reads: { calls: [] } };
        const reply = await ask(token, next, records, controller.signal, request, preferences, drafts, retry.current.reads, review ?? undefined);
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
      const mode = review ?? (result.entries.some(e => e.kind === "balance" && e.date === today())
        ? begin(records, today()) : null);
      remember([...next, { role: "assistant", content, local: result.local }], rows, true, mode);
      capture.sent();
    } catch (e) {
      setMessages(messages);
      setText(prompt);
      if (!controller.signal.aborted) setError(e instanceof ChatError ? e.message :
        e instanceof OfflineError ? "Still offline. Your message is here. Tap Send when connected." :
        "No reply. Your message is here. Tap Send to retry. API charges may apply.");
    } finally { active.current = null; setBusy(false); setReading(false); }
  }

  const canSend = !initial.error && !capturing && (!!text.trim() || !!capture.media.photo);
  function clear() {
    Alert.alert("Clear chat?", "This removes the conversation and any unsaved draft from this phone.", [
      { text: "Cancel" }, { text: "Clear", onPress: () => {
        try {
          const pending = outgoing.current;
          remember([], [], true, null);
          forgetChatBase();
          if (pending) { forgetMedia(capture.media); capture.sent(); setText(""); }
          setError("");
        } catch { setError("Could not clear chat on this phone."); }
      } },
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
      <Pressable accessibilityRole="button" accessibilityState={{ selected: !!session }} disabled={busy || !!initial.error}
        onPress={() => {
          try { remember(messages, drafts, false, session ? null : begin(records, today())); }
          catch { setError("Could not update reconciliation mode."); }
        }} style={{ minHeight: 44, paddingHorizontal: 10, borderRadius: 10, justifyContent: "center", backgroundColor: session ? color.green : color.mint }}>
        <Text style={{ color: session ? color.paper : color.green, fontWeight: "600" }}>{session ? "End review" : "Reconcile"}</Text>
      </Pressable>
      {(!!messages.length || !!outgoing.current) && <Pressable accessibilityRole="button" accessibilityLabel="Clear chat" disabled={busy}
        onPress={clear} style={chat.control}>
        <Ionicons name="trash-outline" size={20} color={busy ? color.line : color.muted} />
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel="Settings" disabled={busy || capturing} onPress={() => settings(text)} style={chat.control}>
        <Ionicons name="settings-outline" size={22} color={busy || capturing ? color.line : color.ink} />
      </Pressable>
    </View>
    <ScrollView ref={scroll} style={ui.fill} contentContainerStyle={chat.thread}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onContentSizeChange={() => { if ((messages.length || session) && !reviewing) scroll.current?.scrollToEnd(); }}>
      {!messages.length && !session && <View style={chat.welcome}>
        <View style={chat.emblem}><Ionicons name="chatbubble-ellipses" size={24} color={color.green} /></View>
        <Text style={chat.headline}>How can I help?</Text>
        <Text style={chat.intro}>These questions and simple expense drafts work offline.</Text>
        <View style={chat.prompts}>
          {ready === false && <Pressable accessibilityRole="button" onPress={() => settings(text)} style={chat.primary}>
            <Ionicons name="key-outline" size={19} color={color.paper} />
            <Text style={chat.action}>Sign in for AI questions</Text>
          </Pressable>}
          {prompts.map(([icon, question]) => <Pressable key={question} accessibilityRole="button"
            disabled={busy || capturing} onPress={() => { changeText(question); input.current?.focus(); }}
            style={({ pressed }) => [chat.prompt, pressed && { backgroundColor: color.line }]}>
            <Ionicons name={icon} size={20} color={color.green} />
            <Text style={[chat.question, ui.fill]}>{question}</Text>
            <Ionicons name="chevron-forward" size={18} color={color.muted} />
          </Pressable>)}
        </View>
      </View>}
      {messages.map((m, i) => m.role === "user" ?
        <View key={i} style={chat.bubble}>
          <Attachments media={m} />
          <Text selectable style={[chat.message, { color: color.paper }]}>{m.content || "Photo"}</Text>
          {m.receipt && <Text selectable numberOfLines={4} style={{ color: color.mint }}>{m.receipt}</Text>}
        </View> :
        <View key={i} style={chat.reply}>
          <Ionicons name={m.local ? "phone-portrait-outline" : "sparkles"} size={17} color={color.green}
            accessibilityLabel={m.local ? "Calculated on this phone" : undefined} style={{ marginTop: 4 }} />
          <Text selectable style={[chat.message, ui.fill]}>
            {replyText(m.content).map((span, j) => <Text key={j} style={[
              span.heading && chat.replyHeading,
              span.emphasis === "bold" && chat.bold,
              span.emphasis === "italic" && chat.italic,
            ]}>{span.text}</Text>)}
          </Text>
        </View>)}
      {busy && <View style={ui.row}><ActivityIndicator color={color.green} size="small" />
        <Text style={chat.question}>{waiting ? "Waiting for connection…" : reading ? "Reading photo…" : "Working…"}</Text></View>}
      {session && <Text selectable accessibilityLiveRegion="polite" style={[chat.question, { padding: 10, backgroundColor: color.mint, borderRadius: 12 }]}>
        {progress(records, drafts, today(), session)}
      </Text>}
      {session && <PaymentTimeline records={records} drafts={drafts} date={today()} last={session.lastPayment === undefined ? session.last : session.lastPayment}
        busy={busy || capturing} select={day => {
          changeText((text.trim() ? text.trimEnd() + "\n" : "") + "On " + day + ", I paid ");
          input.current?.focus();
        }} />}
      <DraftReview drafts={drafts} reviewing={reviewing} busy={busy}
        onToggle={() => setReviewing(!reviewing)} onEdit={setEditing}
        onDiscard={row => editChat([...messages, reviewMessage("discarded")], drafts.filter(d => d.id !== row.id))}
        onSave={() => void commit()} />
    </ScrollView>
    <View style={chat.footer}>
      {!!error && <Text accessibilityLiveRegion="polite" style={ui.error}>{error}</Text>}
      {!busy && <Attachments media={capture.media} remove={removeAttachment} />}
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
        <TextInput ref={input} accessibilityLabel="Message" value={text} onChangeText={changeText} maxLength={2000}
          placeholder="Message"
          placeholderTextColor={color.muted} selectionColor={color.mint} cursorColor={color.green} editable={!busy && !capturing}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={chat.input}
          multiline submitBehavior="newline" scrollEnabled />
        <Pressable accessibilityRole="button" hitSlop={6} accessibilityLabel={busy ? "Stop" : "Send"} disabled={busy ? !active.current : !canSend}
          onPress={() => busy ? active.current?.abort() : void send()}
          style={[chat.send, !canSend && !busy && { backgroundColor: color.mint }]}>
          <Ionicons name={busy ? "stop" : "arrow-up"} size={busy ? 18 : 24} color={canSend || busy ? color.paper : color.green} />
        </Pressable>
      </View>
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
  replyHeading: { fontSize: 18, fontWeight: "700" },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  footer: { paddingHorizontal: 12, paddingBottom: 10, paddingTop: 6, gap: 8 },
  tool: { width: 40, height: 48, alignItems: "center", justifyContent: "center" },
  composer: { flexDirection: "row", alignItems: "flex-end", borderRadius: 25, backgroundColor: color.paper,
    paddingRight: 6, paddingLeft: 4, gap: 3, borderWidth: 1, borderColor: color.mint, elevation: 2 },
  input: { flex: 1, minHeight: 48, maxHeight: 108, padding: 0, paddingVertical: 11, fontSize: 16, color: color.ink },
  send: { width: 36, height: 36, marginVertical: 6, borderRadius: 18, backgroundColor: color.green,
    alignItems: "center", justifyContent: "center" },
});
