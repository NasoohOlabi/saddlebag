import Storage from "expo-sqlite/kv-store";
import { chatPreferences } from "./agent.ts";

export const modelKey = "assistant.model";
export const effortKey = "assistant.effort";

export function readPreferences() {
  return chatPreferences(Storage.getItemSync(modelKey), Storage.getItemSync(effortKey));
}
