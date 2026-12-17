import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, Modal, Switch, Text, View } from "react-native";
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
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const background = useRef(false);
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => {
      background.current = state === "background";
      if (background.current && Storage.getItemSync(lockKey) === "on") setLocked(true);
    });
    return () => listener.remove();
  }, []);
  async function unlock() {
    setChecking(true);
    try {
      if ((await authenticate()).success && !background.current) {
        setLocked(false);
        setStarted(true);
      }
    } catch { setError("Couldn’t open Android authentication. Try again."); }
    finally { setChecking(false); }
  }
  return <>
    {started && <Locked.Provider value={locked}>{children}</Locked.Provider>}
    {locked && <Modal visible onRequestClose={() => {}}>
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: color.background, gap: 16 }}>
        <Text style={ui.title}>{appName} is locked</Text>
        <Button label="Unlock" disabled={checking} onPress={() => void unlock()} />
        {!!error && <Text style={ui.error}>{error}</Text>}
      </View>
    </Modal>}
  </>;
}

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
