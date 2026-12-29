import { restoreSession } from "./src/kestrel.ts";
import { applicationId } from "expo-application";
import { deleteItemAsync, getItem, setItem } from "expo-secure-store";
import { Alert } from "react-native";
import { registerRootComponent } from "expo";
import App from "./src/main";

const sessionKey = "saddlebag.kestrel";
try {
  restoreSession({
    read: () => getItem(sessionKey),
    write: token => setItem(sessionKey, token),
  }, applicationId === "com.nasooholabi.saddlebag.stable");
} catch {
  Alert.alert("Could not restore Kestrel sign-in", "Sign in again from Settings.");
}
registerRootComponent(App);

// Older versions stored a personal OpenAI key. Never read or migrate it.
void deleteItemAsync("saddlebag.openai").catch(() =>
  Alert.alert("Storage cleanup failed", "Revoke any old personal API key at OpenAI. Cleanup will retry on launch."));
