import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, Image, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";
import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { randomUUID } from "expo-crypto";
import { getItemAsync } from "expo-secure-store";
import { secret } from "./assistant.tsx";
import { ChatError } from "./agent.ts";
import { Editor } from "./editor.tsx";
import { today } from "./format.ts";
import type { EntryRecord } from "./ledger.ts";
import { availableOcr, chooseOcr, parseScratch, type Scan } from "./scratch-ai.ts";
import { ocrState, rateScratch, postScratch, readScratch, removeScratch, scratchList, writeScratch, type ScratchNote } from "./storage.ts";
import { Button, color, Field, Section, ui } from "./ui.tsx";

function fresh(): ScratchNote {
  const now = new Date();
  return { id: randomUUID(), text: "", strokes: [], created: today(now) + " " +
    [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, "0")).join(":") };
}

async function copyImage(uri: string) {
  const size = await Image.getSize(uri);
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(size.width, size.height) > 2400) context.resize(size.width > size.height ? { width: 2400 } : { height: 2400 });
  const image = await context.renderAsync();
  const jpg = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.88 });
  const photo = "scratch-" + randomUUID() + ".jpg";
  new File(jpg.uri).move(new File(Paths.document, photo));
  return photo;
}

export async function receiveScratch(type: string, value: string) {
  const note = fresh();
  if (type === "image" && value.startsWith("content://")) note.photo = await copyImage(value);
  else if ((type === "text" || type === "url") && value.trim()) note.text = value;
  else throw new Error("Unsupported share");
  await writeScratch(note);
  return note;
}

export function Scratch({ close, records, reload, initial }: {
  initial?: ScratchNote;
  close: () => void; records: EntryRecord[]; reload: () => Promise<void>;
}) {
  const [note, setNote] = useState(() => initial ?? fresh());
  const [items, setItems] = useState<Awaited<ReturnType<typeof scratchList>>>([]);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState("");
  const [width, setWidth] = useState(1);
  const svg = useRef<Svg>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const active = useRef<AbortController | null>(null);
  const item = items.find(row => row.id === note.id);
  const posted = !!item?.posted;
  const hasData = !!(note.transcript?.trim() || note.text.trim() || note.strokes.length || note.photo);

  async function refresh() { setItems(await scratchList()); }
  useEffect(() => { void refresh().catch(() => setError("Couldn’t load notes.")); }, []);

  function change(patch: Partial<ScratchNote>) {
    setNote(current => ({ ...current, ...patch, scan: undefined, draft: undefined }));
    setDirty(true);
    setError("");
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (e) {
      if (!active.current?.signal.aborted) setError(e instanceof ChatError ? e.message : "Couldn’t finish. Check storage or connection and try again.");
    } finally { active.current = null; setBusy(false); }
  }

  async function save() {
    if (!dirty) return;
    if (!hasData) {
      if (item) throw new ChatError("Keep some content or delete this note.");
      return;
    }
    await writeScratch(note);
    setDirty(false);
    await refresh();
  }

  function show(next: ScratchNote) {
    Keyboard.dismiss();
    setNote(next);
    setDirty(false);
    scroll.current?.scrollTo({ y: 0 });
  }

  async function attach() {
    const pick = await getDocumentAsync({ type: "image/*", copyToCacheDirectory: true });
    if (pick.canceled) return;
    const source = new File(pick.assets[0].uri);
    try {
      const photo = await copyImage(source.uri);
      const next = { ...note, photo, scan: undefined, draft: undefined };
      await writeScratch(next);
      setNote(next);
      setDirty(false);
      await refresh();
    } finally { if (source.exists) source.delete(); }
  }

  async function parse(fromTranscript = false) {
    active.current = new AbortController();
    await save();
    const key = await getItemAsync(secret);
    if (!key) throw new ChatError("Add your OpenAI key in More → Settings first.");
    const images: string[] = [];
    if (!fromTranscript && note.photo) images.push("data:image/jpeg;base64," + await new File(Paths.document, note.photo).base64());
    if (!fromTranscript && note.strokes.length && svg.current) {
      const png = await new Promise<string>(resolve => svg.current!.toDataURL(resolve, { width: 1440, height: 1080 }));
      images.push("data:image/png;base64," + png.replace(/\s/g, ""));
    }
    if (active.current.signal.aborted) return;
    const input = fromTranscript ? { created: note.created, text: note.transcript! } : note;
    let scan: Scan | undefined;
    if (images.length) {
      const kind = note.strokes.length ? "handwriting" : "receipt";
      const state = await ocrState(kind);
      const ids = await availableOcr(key, active.current.signal);
      scan = { kind, model: chooseOcr(state, ids), generation: state.generation };
    }
    const result = await parseScratch(key, input, images, active.current.signal, { ocrModel: scan?.model });
    if (active.current.signal.aborted) return;
    const next = fromTranscript
      ? { ...note, draft: result.draft }
      : { ...note, scan, draft: undefined, ...result };
    if (fromTranscript && !result.draft) setError("No single transaction found in the transcription.");
    await writeScratch(next);
    setNote(next);
    await refresh();
  }

  function pen(event: GestureResponderEvent, start: boolean) {
    const { locationX, locationY } = event.nativeEvent;
    const point = Math.round(locationX * 720 / width) + " " + Math.round(locationY * 720 / width);
    setNote(current => {
      const strokes = [...current.strokes];
      if (start || !strokes.length) strokes.push("M" + point + "l0.1 0");
      else strokes[strokes.length - 1] += "L" + point;
      return { ...current, strokes, scan: undefined, draft: undefined };
    });
    setDirty(true);
  }

  function leave() { if (!busy) void run(async () => { await save(); close(); }); }
  function erase() {
    Alert.alert("Delete scratch note?", "This removes its handwriting, image and transcription. Ledger entries stay unchanged.", [
      { text: "Cancel" }, { text: "Delete", style: "destructive", onPress: () => void run(async () => {
        await removeScratch(note.id);
        if (note.photo) {
          const file = new File(Paths.document, note.photo);
          if (file.exists) file.delete();
        }
        show(fresh());
        await refresh();
      }) },
    ]);
  }

  return <Modal animationType="slide" onRequestClose={leave}>
    <SafeAreaView style={{ flex: 1, backgroundColor: color.background }}>
      <View style={[ui.between, { padding: 14 }]}>
        <Button label="Back" variant="secondary" onPress={leave} disabled={busy} />
        <Text style={ui.title}>Scratch</Text>
        <Button label={item ? "New" : "Save"} disabled={busy || (!item && !hasData)}
          onPress={() => void run(async () => { await save(); show(fresh()); })} />
      </View>
      {!!error && <Text style={[ui.error, { paddingHorizontal: 16 }]}>{error}</Text>}
      <ScrollView ref={scroll} scrollEnabled={!drawing} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 80 }}>
        <View style={ui.between}>
          <Text style={ui.label}>{posted ? "Saved to ledger" : item ? note.created : "Write with your pen or finger"}</Text>
          <Button label="Undo" variant="secondary" disabled={busy || posted || !note.strokes.length}
            onPress={() => change({ strokes: note.strokes.slice(0, -1) })} />
        </View>
        <View style={styles.pad} accessibilityLabel="Handwriting pad" onLayout={e => setWidth(e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => !busy && !posted} onResponderTerminationRequest={() => false}
          onResponderGrant={e => { Keyboard.dismiss(); setDrawing(true); pen(e, true); }}
          onResponderMove={e => pen(e, false)} onResponderRelease={() => setDrawing(false)} onResponderTerminate={() => setDrawing(false)}>
          <Svg ref={svg} pointerEvents="none" width="100%" height="100%" viewBox="0 0 720 540">
            <Rect width={720} height={540} fill="white" />
            {note.strokes.map((d, i) => <Path key={i} d={d} stroke={color.ink} strokeWidth={3.5}
              strokeLinecap="round" strokeLinejoin="round" fill="none" />)}
          </Svg>
        </View>
        <Field label="Quick note" placeholder="Type a reminder or add context…" multiline value={note.text}
          editable={!busy && !posted} onChangeText={text => change({ text })} maxLength={4000} />
        {note.photo && <Image source={{ uri: new File(Paths.document, note.photo).uri }} resizeMode="contain"
          style={{ width: "100%", height: 220 }} accessibilityLabel="Attached image" />}
        {!posted && <View style={ui.wrap}>
          {!note.photo && <Button label="Add image" variant="secondary" disabled={busy} onPress={() => void run(attach)} />}
          {item && dirty && <Button label="Save changes" disabled={busy} onPress={() => void run(save)} />}
          <Button label={busy ? "Working…" : "Parse with AI"} disabled={busy || !(note.text.trim() || note.photo || note.strokes.length)} onPress={() =>
            Alert.alert(note.transcript !== undefined ? "Replace transcription and draft?" : "Send this note to OpenAI?", "OpenAI will receive the quick note, capture time, handwriting and attached image. API charges apply.", [
              { text: "Cancel" }, { text: "Send", onPress: () => void run(() => parse()) },
            ])} />
          {busy && active.current && <Button label="Stop" variant="secondary" onPress={() => active.current?.abort()} />}
        </View>}
        {note.transcript !== undefined && <>
          <Field label="Transcription" multiline value={note.transcript} editable={!busy}
            placeholder="Enter the transcription here" autoCorrect={false}
            onChangeText={transcript => {
              setNote(current => ({ ...current, transcript, draft: undefined }));
              setDirty(true);
              setError("");
            }} />
          {posted && dirty && <Button label="Save changes" disabled={busy} onPress={() => void run(save)} />}
          {note.scan && <View style={ui.stack}>
            <Text style={ui.muted}>{note.scan.model} {note.scan.rating === undefined
              ? "  How was the original transcription?" : note.scan.rating ? "  Rated good" : "  Rated poor"}</Text>
            {note.scan.rating === undefined && <View style={ui.wrap}>
              {[true, false].map(good => <Button key={String(good)} label={good ? "Good" : "Poor"}
                variant="secondary" disabled={busy} onPress={() => void run(async () => {
                  setNote(await rateScratch(note, good));
                  setDirty(false);
                  await refresh();
                })} />)}
            </View>}
          </View>}
          {!posted && !note.draft && <Button label="Draft from transcription"
            disabled={busy || !note.transcript.trim()} onPress={() =>
              Alert.alert("Send transcription to OpenAI?", "Only the transcription and capture time will be sent. API charges apply.", [
                { text: "Cancel" }, { text: "Send", onPress: () => void run(() => parse(true)) },
              ])} />}
        </>}
        {!posted && note.draft && <Button label="Review transaction" disabled={busy} onPress={() => setReview(true)} />}
        {(item || hasData) && <Button label="Delete note" variant="danger" disabled={busy} onPress={erase} />}
        <Section title={"Saved notes · " + items.length}>
          {!items.length && <Text style={ui.muted}>Notes stay on this phone until you choose to parse them.</Text>}
          {items.map(row => <Pressable key={row.id} accessibilityRole="button" disabled={busy} style={[ui.divider, { paddingVertical: 9 }]}
            onPress={() => void run(async () => { await save(); show(await readScratch(row.id)); })}>
            <Text style={ui.label} numberOfLines={1}>{row.title}</Text>
            <Text style={ui.muted}>{row.created}{row.posted ? " · Saved to ledger" : ""}</Text>
          </Pressable>)}
        </Section>
      </ScrollView>
      {review && note.draft && <Editor records={records} request={{ kind: "transaction", scratch: note.draft }}
        saving={busy} close={() => setReview(false)} remove={() => {}} save={async value => {
          setBusy(true);
          try { await postScratch(note.id, value); setReview(false); await reload(); await refresh(); }
          finally { setBusy(false); }
        }} />}
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  pad: { width: "100%", aspectRatio: 4 / 3, borderRadius: 16, overflow: "hidden", backgroundColor: color.white },
});
