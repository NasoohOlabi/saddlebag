import { memo, useEffect, useRef, useState, type RefObject } from "react";
import { Alert, AppState, Image, Pressable, ScrollView, Text, View } from "react-native";
import { File, Paths } from "expo-file-system";
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync } from "expo-image-picker";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { ExpoSpeechRecognitionModule as speech, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { randomUUID } from "expo-crypto";
import { copyImage, uploadPhoto } from "./photo.ts";
import { color, ui } from "./ui.tsx";
import { ChatError, type Message } from "./agent.ts";

export type Media = Pick<Message, "photo" | "audio">;

function cached(name?: string) {
  if (!name || !/^chat-[a-f0-9-]+\.(jpg|wav)$/.test(name)) return;
  const file = new File(Paths.cache, name);
  return file.exists ? file : undefined;
}

function clips(audio: Media["audio"]) {
  return Array.isArray(audio) ? audio : audio ? [audio] : [];
}

export function forgetMedia({ photo, audio }: Media) {
  for (const name of [photo, ...clips(audio)]) {
    try { cached(name)?.delete(); } catch { /* Android can evict cache files at any time. */ }
  }
}

export async function readPhoto(name: string, signal?: AbortSignal) {
  const file = cached(name);
  if (!file) throw new ChatError("Photo no longer available. Remove it or attach it again.");
  return uploadPhoto(file, signal);
}

function Playback({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  return <Pressable accessibilityRole="button" onPress={async () => {
    if (status.playing) return player.pause();
    if (status.didJustFinish || status.currentTime >= status.duration) await player.seekTo(0);
    player.play();
  }} style={{ padding: 10, backgroundColor: color.mint, borderRadius: 16 }}>
    <Text style={ui.label}>{status.playing ? "Pause" : "Play voice"} · {Math.ceil(status.duration)}s</Text>
  </Pressable>;
}

export const Attachments = memo(function Attachments({ media, remove }: { media: Media; remove?: (key: keyof Media) => void }) {
  const photo = cached(media.photo);
  const audio = clips(media.audio);
  if (!media.photo && !media.audio) return null;
  return <View style={ui.wrap}>
    {photo && <Image accessibilityLabel="Attached photo" source={{ uri: photo.uri }}
      style={{ width: remove ? 64 : 180, height: remove ? 64 : 130, borderRadius: 10 }} resizeMode="contain" />}
    {!!media.photo && !photo && <Text style={[ui.muted, {color: "#bbb"}]}>Photo unavailable</Text>}
    {remove && media.photo && <Pressable onPress={() => remove("photo")}><Text style={[ui.label, {color: "#eee"}]}>Remove photo</Text></Pressable>}
    {audio.length > 0 && <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
      {audio.map(name => {
        const file = cached(name);
        return file && <Playback key={name} uri={file.uri} />;
      })}
    </ScrollView>}
    {remove && media.audio && <Pressable onPress={() => remove("audio")}><Text style={[ui.label, {color: "#eee"}]}>{audio.length > 1 ? "Remove all audio" : "Remove audio"}</Text></Pressable>}
  </View>;
});

export function useCapture(append: (words: string) => void, error: (message: string) => void,
  retained: RefObject<Media | undefined>) {
  const [media, setMedia] = useState<Media>(() => ({ photo: retained.current?.photo, audio: retained.current?.audio }));
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const [picking, setPicking] = useState(false);
  const session = useRef<{ words: string; audio?: string; failure?: string } | null>(null);
  const mounted = useRef(true);
  const pending = useRef(media);
  function update(next: Media) {
    pending.current = next;
    setMedia(next);
  }
  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener("change", state => {
      if (state === "background" && session.current) speech.stop();
    });
    return () => {
      mounted.current = false;
      sub.remove();
      if (session.current) speech.abort();
      // A sent message awaiting a reply owns its attachments across navigation.
      const { photo, audio } = pending.current;
      forgetMedia({
        photo: photo === retained.current?.photo ? undefined : photo,
        audio: clips(audio).filter(name => !clips(retained.current?.audio).includes(name)),
      });
    };
  }, [retained]);
  useSpeechRecognitionEvent("result", event => {
    const current = session.current;
    if (!current) return;
    const words = event.results[0]?.transcript.trim() ?? "";
    if (event.isFinal) current.words = [current.words, words].filter(Boolean).join(" ");
    setPartial(event.isFinal ? current.words : [current.words, words].filter(Boolean).join(" "));
  });
  useSpeechRecognitionEvent("error", event => {
    if (!session.current) return;
    if (event.error === "language-not-supported") session.current.failure = "This speech language is unavailable on your phone.";
    if (event.error === "network") session.current.failure = "Speech recognition needs a connection. Try again online.";
    if (event.error === "audio-capture") session.current.failure = "Microphone unavailable. Close other recording apps and try again.";
  });
  useSpeechRecognitionEvent("audioend", ({ uri }) => {
    if (session.current && uri) session.current.audio = uri.split("/").pop();
  });
  useSpeechRecognitionEvent("end", () => {
    const current = session.current;
    session.current = null;
    setListening(false);
    setPartial("");
    if (!current) return;
    if (current.audio && current.words) update({ ...pending.current, audio: [...clips(pending.current.audio), current.audio] });
    if (current.words) append(current.words);
    else {
      forgetMedia({ audio: current.audio });
      error(current.failure ?? "No speech recognized. Check the language or type your message.");
    }
  });

  async function start(lang: string) {
    setListening(true);
    error("");
    try {
      if (!speech.isRecognitionAvailable()) throw new Error();
      const permission = await speech.requestPermissionsAsync();
      if (!mounted.current) return;
      if (!permission.granted) {
        setListening(false);
        return error("Allow microphone access in Android settings to dictate.");
      }
      session.current = { words: "" };
      speech.start({ lang, interimResults: true, continuous: true,
        recordingOptions: { persist: speech.supportsRecording(), outputFileName: "chat-" + randomUUID() + ".wav" } });
    } catch {
      session.current = null;
      setListening(false);
      error("Check that Android speech recognition is enabled.");
    }
  }

  async function pick(camera: boolean) {
    setPicking(true);
    error("");
    try {
      if (camera && !(await requestCameraPermissionsAsync()).granted) {
        return error("Allow camera access in Android settings or choose a photo from the gallery.");
      }
      const result = await (camera ? launchCameraAsync : launchImageLibraryAsync)({ mediaTypes: ["images"] });
      if (result.canceled) return;
      const source = new File(result.assets[0].uri);
      const photo = await copyImage(source.uri, true);
      try {
        if (source.uri.startsWith(Paths.cache.uri + "/") && source.exists) source.delete();
      } catch { /* The picker may have removed its temporary copy. */ }
      if (mounted.current) update({ ...pending.current, photo });
      else forgetMedia({ photo });
    } catch { error("Couldn't attach photo. Check camera access or choose another image."); }
    finally { setPicking(false); }
  }
  return { media, listening, partial, picking, sent: () => update({}),
    remove(key: keyof Media) {
      forgetMedia({ [key]: media[key] });
      update({ ...media, [key]: undefined });
    },
    photo: () => Alert.alert("Attach a photo", "Sending shares the photo with OpenAI via Kestrel.", [
      { text: "Camera", onPress: () => void pick(true) },
      { text: "Gallery", onPress: () => void pick(false) }, { text: "Cancel" },
    ]),
    voice: () => listening ? speech.stop() : Alert.alert("Speak a message",
      "Android speech recognition may process audio online. Tap stop when finished, then check the transcript before sending.", [
        { text: "English", onPress: () => void start("en-US") },
        { text: "العربية", onPress: () => void start("ar-SY") }, { text: "Cancel" },
      ]),
  };
}
