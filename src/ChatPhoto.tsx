import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Image, Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { chatColor as color } from "./chat-color.ts";
import { PhotoViewer } from "./PhotoViewer.tsx";

export function ChatPhoto({ uri, remove }: { uri: string; remove?: () => void }) {
  const { width, height } = useWindowDimensions();
  const [aspect, setAspect] = useState(1);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const maxWidth = Math.min(320, (width - 32) * 0.84);
  const maxHeight = Math.min(340, height * 0.5);
  const size = remove ? { width: 76, height: 76 } : {
    width: Math.min(maxWidth, Math.max(140, maxHeight * aspect)),
    height: Math.min(maxHeight, Math.max(96, maxWidth / aspect)),
  };
  return <View style={styles.frame}>
    {failed ? <Text style={styles.caption}>Photo unavailable</Text> :
      <Pressable accessibilityRole="button" accessibilityLabel="Preview photo"
        onPress={() => { Keyboard.dismiss(); setOpen(true); }}
        style={({ pressed }) => [styles.thumb, size, pressed && { opacity: 0.8 }]}>
        <Image source={{ uri }} resizeMode="cover" style={StyleSheet.absoluteFill}
          onError={() => setFailed(true)}
          onLoad={({ nativeEvent: { source } }) => {
            if (source.width && source.height) setAspect(source.width / source.height);
          }} />
        {!remove && <View style={styles.expand}>
          <Ionicons name="expand-outline" size={16} color="white" />
        </View>}
      </Pressable>}
    {remove && <Pressable accessibilityRole="button" accessibilityLabel="Remove photo" hitSlop={8}
      onPress={remove} style={failed ? styles.remove : [styles.remove, styles.corner]}>
      <Ionicons name="close" size={17} color="white" />
    </Pressable>}
    {open && <PhotoViewer uri={uri} close={() => setOpen(false)} />}
  </View>;
}

export function PhotoTranscript({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={{ maxWidth: "100%" }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
      style={styles.toggle}>
      <Ionicons name="document-text-outline" size={15} color={color.muted} />
      <Text style={styles.caption}>{expanded ? "Hide text" : "View text"}</Text>
      <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={color.muted} />
    </Pressable>
    {expanded && <Text selectable style={styles.transcript}>{text}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { flexDirection: "row", alignItems: "center", gap: 8 },
  thumb: { backgroundColor: color.surface, borderRadius: 16, overflow: "hidden" },
  expand: { position: "absolute", bottom: 9, right: 9, padding: 6, borderRadius: 16, backgroundColor: "#0009" },
  remove: { backgroundColor: "#000b", borderRadius: 15, padding: 5 },
  corner: { position: "absolute", top: 3, right: 3 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, minHeight: 40 },
  caption: { color: color.muted, fontSize: 13 },
  transcript: { color: color.ink, fontSize: 14, lineHeight: 20, paddingHorizontal: 10, paddingBottom: 10 },
});
