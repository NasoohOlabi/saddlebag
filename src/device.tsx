import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Alert, AppState, Modal, StyleSheet, Switch, Text, View } from "react-native";
import * as Auth from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import Storage from "expo-sqlite/kv-store";
import { appName, Button, color, ui } from "./ui.tsx";

const lockKey = "device.lock";
export const Locked = createContext(false);
const reminder = "scratch-review";
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
  }),
});
const authenticate = () => Auth.authenticateAsync({
  promptMessage: "Unlock " + appName, biometricsSecurityLevel: "strong", disableDeviceFallback: false,
});

export function DeviceGate({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(() => Storage.getItemSync(lockKey) === "on");
  const [started, setStarted] = useState(!locked);
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => {
      if (state === "background" && Storage.getItemSync(lockKey) === "on") setLocked(true);
    });
    return () => listener.remove();
  }, []);
  return <>
    {started && <Locked.Provider value={locked}>{children}</Locked.Provider>}
    {locked && <LockScreen onUnlock={() => { setStarted(true); setLocked(false); }} />}
  </>;
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [shown, setShown] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  async function unlock() {
    if (pending.current || AppState.currentState !== "active") return;
    pending.current = true;
    setChecking(true);
    setError("");
    try {
      const result = await authenticate();
      if (result.success && AppState.currentState === "active") onUnlock();
      else if (!result.success && result.error === "not_enrolled") {
        setError("Set up a screen lock in Android Settings, then try again.");
      }
    } catch { setError("Could not open Android authentication. Try again."); }
    finally { pending.current = false; setChecking(false); }
  }

  useEffect(() => {
    if (!shown) return;
    // The device credential screen can itself background the app.
    let needsPrompt = AppState.currentState !== "active";
    const listener = AppState.addEventListener("change", state => {
      if (state === "background") needsPrompt = true;
      if (state === "active" && needsPrompt) {
        needsPrompt = false;
        void unlock();
      }
    });
    if (!needsPrompt) void unlock();
    return () => listener.remove();
  }, [shown]);

  return <Modal visible onShow={() => setShown(true)} onRequestClose={() => {}}>
    <View style={gate.screen}>
      <View style={gate.content}>
        <View style={gate.mark}>
          <Ionicons name="lock-closed-outline" size={40} color={color.green} />
        </View>
        <Text accessibilityRole="header" style={gate.title}>{appName} is locked</Text>
        <Text style={[ui.muted, gate.center]}>Use your fingerprint or screen lock to continue.</Text>
        {!!error && <Text accessibilityRole="alert" style={[ui.error, gate.center]}>{error}</Text>}
        <View style={gate.action}>
          <Button label={checking ? "Unlocking..." : "Unlock"} disabled={checking} onPress={() => void unlock()} />
        </View>
      </View>
    </View>
  </Modal>;
}

const gate = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: color.background, padding: 28 },
  content: { width: "100%", maxWidth: 340, alignItems: "center", gap: 10 },
  mark: { width: 84, height: 84, borderRadius: 42, backgroundColor: color.mint,
    alignItems: "center", justifyContent: "center", marginBottom: 12 },
  title: { color: color.ink, fontSize: 24, fontWeight: "700", textAlign: "center", letterSpacing: -0.5 },
  center: { textAlign: "center", maxWidth: 250 },
  action: { marginTop: 16, width: "100%" },
});

export function DeviceSettings() {
  const [lock, setLock] = useState(() => Storage.getItemSync(lockKey) === "on");
  const [scheduled, setScheduled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void Notifications.getAllScheduledNotificationsAsync().then(list =>
      setScheduled(list.some(n => n.identifier === reminder))).catch(() => setScheduled(false));
  }, []);

  async function toggleLock() {
    setBusy(true);
    try {
      if (!(await authenticate()).success) {
        Alert.alert("Lock unchanged", "Use an enrolled fingerprint or your device screen lock to confirm.");
        return;
      }
      Storage.setItemSync(lockKey, lock ? "off" : "on");
      setLock(!lock);
    } catch { Alert.alert("Couldn’t change app lock"); }
    finally { setBusy(false); }
  }

  async function toggleReminder() {
    setBusy(true);
    try {
      if (scheduled) await Notifications.cancelScheduledNotificationAsync(reminder);
      else {
        await Notifications.setNotificationChannelAsync(reminder, {
          name: "Ledger reminders", importance: Notifications.AndroidImportance.DEFAULT,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
        if (!(await Notifications.requestPermissionsAsync()).granted) {
          Alert.alert("Notifications are off", "Allow notifications for Saddlebag in Android Settings to enable reminders.");
          return;
        }
        await Notifications.scheduleNotificationAsync({
          identifier: reminder,
          content: { title: appName, body: "Time for your daily review." },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, channelId: reminder, hour: 20, minute: 0 },
        });
      }
      setScheduled(!scheduled);
    } catch { Alert.alert("Couldn’t update the reminder"); }
    finally { setBusy(false); }
  }

  return <View style={ui.section}>
    <View style={ui.row}>
      <View style={ui.fill}>
        <Text style={ui.label}>App lock</Text>
        <Text style={ui.muted}>Use fingerprint or screen lock on return</Text>
      </View>
      <Switch accessibilityLabel="App lock" value={lock} disabled={busy} trackColor={{ true: color.green }}
        onValueChange={() => void toggleLock()} />
    </View>
    <View style={ui.divider} />
    <View style={ui.row}>
      <View style={ui.fill}>
        <Text style={ui.label}>Daily review</Text>
        <Text style={ui.muted}>Remind me around 8 PM local time</Text>
      </View>
      <Switch accessibilityLabel="Daily review" value={!!scheduled} disabled={busy || scheduled === undefined}
        trackColor={{ true: color.green }} onValueChange={() => void toggleReminder()} />
    </View>
  </View>;
}
