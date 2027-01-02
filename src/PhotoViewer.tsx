import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useRef, useState } from "react";
import { AppState, Image, Modal, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

type Size = { width: number; height: number };
type Point = { x: number; y: number };
type Tap = Point & { time: number };
const initial = { x: 0, y: 0, scale: 1 };

function focus({ nativeEvent: { touches } }: GestureResponderEvent) {
  const [a, b = a] = touches;
  return {
    x: (a.locationX + b.locationX) / 2,
    y: (a.locationY + b.locationY) / 2,
    span: Math.hypot(a.locationX - b.locationX, a.locationY - b.locationY),
  };
}

function Photo({ uri }: { uri: string }) {
  const [frame, setFrame] = useState<Size>({ width: 0, height: 0 });
  const [source, setSource] = useState<Size>();
  const [failed, setFailed] = useState(false);
  const [pose, setPose] = useState(initial);
  const current = useRef(initial);
  const anchor = useRef<{ point: ReturnType<typeof focus>; pose: typeof initial } | null>(null);
  const tap = useRef<Tap | null>(null);
  const previous = useRef<Tap | null>(null);

  function cancel() {
    anchor.current = tap.current = previous.current = null;
  }

  function zoom(from: Point, to: Point, start: typeof initial, scale: number) {
    if (!source) return;
    const fit = Math.min(frame.width / source.width, frame.height / source.height);
    // Keep the same point under the fingers until a photo edge meets the viewport.
    const offset = (axis: "x" | "y", dimension: "width" | "height") => {
      const center = frame[dimension] / 2;
      const limit = Math.max(0, source[dimension] * fit * scale / 2 - center);
      const value = to[axis] - center - (from[axis] - center - start[axis]) * scale / start.scale;
      return Math.max(-limit, Math.min(limit, value));
    };
    current.current = { scale, x: offset("x", "width"), y: offset("y", "height") };
    setPose(current.current);
  }

  function begin(event: GestureResponderEvent) {
    const point = focus(event);
    anchor.current = { point, pose: current.current };
    tap.current = event.nativeEvent.touches.length === 1 ? { ...point, time: Date.now() } : null;
    if (!tap.current) previous.current = null;
  }

  function move(event: GestureResponderEvent) {
    const start = anchor.current;
    if (!start || !event.nativeEvent.touches.length) return;
    const point = focus(event);
    if (tap.current && Math.hypot(point.x - tap.current.x, point.y - tap.current.y) > 10) {
      tap.current = previous.current = null;
    }
    const ratio = start.point.span ? point.span / start.point.span : 1;
    zoom(start.point, point, start.pose, Math.max(1, Math.min(6, start.pose.scale * ratio)));
  }

  function end(event: GestureResponderEvent) {
    if (event.nativeEvent.touches.length) {
      anchor.current = { point: focus(event), pose: current.current };
      tap.current = null;
      return;
    }
    const last = previous.current;
    const point = tap.current;
    cancel();
    if (!point || Date.now() - point.time > 250) return;
    if (last && point.time - last.time < 320 && Math.hypot(point.x - last.x, point.y - last.y) < 32) {
      zoom(point, point, current.current, current.current.scale > 1 ? 1 : 3);
    } else {
      previous.current = point;
    }
  }

  if (failed) return <Text style={styles.error}>Couldn’t load this photo.</Text>;
  return <View style={StyleSheet.absoluteFill} onLayout={({ nativeEvent }) => {
    cancel();
    setFrame(nativeEvent.layout);
    current.current = initial;
    setPose(initial);
  }} onTouchStart={begin} onTouchMove={move} onTouchEnd={end} onTouchCancel={cancel}>
    <Image pointerEvents="none" source={{ uri }} resizeMode="contain" resizeMethod="scale"
      onLoad={({ nativeEvent }) => setSource(nativeEvent.source)} onError={() => setFailed(true)}
      style={[StyleSheet.absoluteFill, { transform: [
        { translateX: pose.x }, { translateY: pose.y }, { scale: pose.scale },
      ] }]} />
  </View>;
}

export function PhotoViewer({ uri, close }: { uri: string; close: () => void }) {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") close();
    });
    return () => subscription.remove();
  }, [close]);

  return <Modal visible onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
    <SafeAreaProvider style={styles.screen}>
      <Photo key={uri} uri={uri} />
      <SafeAreaView pointerEvents="box-none" edges={["top", "right", "left"]} style={StyleSheet.absoluteFill}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={close} style={styles.close}>
          <Ionicons name="close" size={28} color="white" />
        </Pressable>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "black", justifyContent: "center" },
  error: { textAlign: "center", color: "white" },
  close: {
    alignSelf: "flex-end", margin: 12, width: 48, height: 48, borderRadius: 24,
    alignItems: "center", justifyContent: "center", backgroundColor: "rgba(30,30,30,0.8)",
  },
});
