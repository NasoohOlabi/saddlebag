import Storage from "expo-sqlite/kv-store";
import { chatPreferences, model } from "./agent.ts";

export const modelKey = "assistant.model";
export const effortKey = "assistant.effort";
export const fastKey = (id: string) => "assistant.fast." + id;

export function readPreferences() {
  const id = Storage.getItemSync(modelKey) ?? model;
  return chatPreferences(id, Storage.getItemSync(effortKey), Storage.getItemSync(fastKey(id)) === "1");
}
