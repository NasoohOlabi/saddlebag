import { deleteItemAsync } from "expo-secure-store";
import { Alert } from "react-native";
import { registerRootComponent } from "expo";
import App from "./src/main";

registerRootComponent(App);

// Older versions stored a personal OpenAI key. Never read or migrate it.
void deleteItemAsync("saddlebag.openai").catch(() =>
  Alert.alert("Storage cleanup failed", "Revoke any old personal API key at OpenAI. Cleanup will retry on launch."));
