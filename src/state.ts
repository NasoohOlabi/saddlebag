import { createResource, createSignal } from "solid-js";
import { api, auth, revision, type Dashboard } from "./client.ts";

export const [session, { refetch: refreshSession }] = createResource(async () => {
  const result = await auth.getSession();
  if (result.error) throw new Error("Session unavailable");
  return result.data?.user ?? null;
});

export const [requested, requestLedger] = createSignal(false);
export const [ledger, { refetch }] = createResource(
  () => requested() && revision(), () => api<Dashboard>("/api/dashboard")
);
