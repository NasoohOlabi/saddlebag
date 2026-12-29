import { gzipSync, strToU8 } from "fflate";
import { z } from "zod";
import { AssistantLink, uploadBuffer } from "./assistant-link.ts";
import { expandRequest, type AssistantRequest } from "./assistant-protocol.ts";

const origin = "https://kestrel-667f9182.up.railway.app";
export const responsesUrl = origin + "/v1/responses";
export const assistantUrl = origin + "/v1/saddlebag/responses";

type RequestContext = { token: string; signal: AbortSignal; request: typeof fetch };

export function postResponses({ token, signal, request }: RequestContext, payload: object) {
  const json = JSON.stringify(payload);
  const bytes = strToU8(json);
  const gzip = gzipSync(bytes, { level: 6, mtime: 0 });
  const useGzip = gzip.byteLength + "Content-Encoding: gzip\r\n".length < bytes.byteLength;
  return request(responsesUrl, {
    method: "POST", signal,
    headers: {
      Authorization: "Bearer " + token, "Content-Type": "application/json", Prefer: "return=minimal",
      ...(useGzip && { "Content-Encoding": "gzip" }),
    },
    body: useGzip ? uploadBuffer(gzip) : json,
  });
}

export function postAssistant(context: RequestContext, payload: AssistantRequest) {
  const { token, signal, request } = context;
  const legacy = () => postResponses(context, expandRequest(payload));
  if (!session?.link || token !== session.token) return legacy();
  return session.link.post(payload, signal, (body, headers) => request(assistantUrl, {
    method: "POST", signal, body,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...headers },
  }), legacy);
}

export function forgetChatBase() { session?.link?.clear(); }

const grant = z.object({
  access_token: z.string().regex(/^[A-Za-z0-9._-]+$/),
  expires_in: z.number().int().min(10).max(900).optional(),
  token_type: z.literal("Bearer"),
});

type Vault = { read(): string | null; write(token: string): void };
let vault: Vault;
export function restoreSession(storage: Vault, stable = true) {
  vault = storage;
  const token = storage.read();
  session = token ? { token, expires: Infinity, link: stable ? new AssistantLink() : undefined } : undefined;
}

let session: { token: string; expires: number; link?: AssistantLink } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function accessToken() {
  return session && session.expires > Date.now() ? session.token : undefined;
}
async function revoke(token: string, request: typeof fetch) {
  const response = await request(origin + "/oauth/revoke", {
    method: "POST", headers: { Authorization: "Bearer " + token },
  });
  if (response.status !== 204 && response.status !== 401) throw new Error("Revocation failed");
}

export async function signOut(request = fetch) {
  const current = session;
  if (!current) return;
  if (current.expires === Infinity) await revoke(current.token, request);
  if (current === session) clearSession();
}

function clearSession() {
  const permanent = session?.expires === Infinity;
  clearTimeout(timer);
  session = undefined;
  try { if (permanent) vault.write(""); }
  finally { listeners.forEach(fn => fn()); }
}
export function rejectSession(token: string) {
  if (session?.token === token) {
    try { clearSession(); } catch { return "Could not clear the revoked session. Sign in again in Settings."; }
  }
  return "Session no longer valid. Sign in to Kestrel again in Settings.";
}

export async function authorize(dev: boolean, state: string, verifier: string, challenge: string,
  open: (url: string, redirect: string) => Promise<string | undefined>, request = fetch) {
  const client = dev
    ? { client_id: "saddlebag-dev", redirect_uri: "app.saddlebag.dev:/oauth2redirect" }
    : { client_id: "saddlebag", redirect_uri: "app.saddlebag:/oauth2redirect" };
  const query = new URLSearchParams({ ...client, state, response_type: "code",
    code_challenge_method: "S256", code_challenge: challenge });
  const callback = await open(origin + "/oauth/authorize?" + query, client.redirect_uri);
  if (!callback) return;
  const prefix = client.redirect_uri + "?";
  const params = new URLSearchParams(callback.slice(prefix.length));
  const code = params.get("code");
  if (!callback.startsWith(prefix) || callback.includes("#") || params.has("error") ||
    params.getAll("state").length !== 1 || params.get("state") !== state ||
    params.getAll("code").length !== 1 || !code || !/^[\w-]{43}$/.test(code)) throw new Error("Invalid callback");

  const start = Date.now();
  const response = await request(origin + "/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...client, code, code_verifier: verifier, grant_type: "authorization_code" }).toString(),
  });
  if (!response.ok) throw new Error("Sign-in failed");
  const result = grant.parse(await response.json());
  // Older deployments issue short-lived tokens. Never persist those.
  const expires = result.expires_in ? start + result.expires_in * 1000 - 5000 : Infinity;
  if (expires === Infinity) {
    try { vault.write(result.access_token); }
    catch (error) {
      await revoke(result.access_token, request).catch(() => {});
      throw error;
    }
  }
  if (expires <= Date.now()) throw new Error("Expired token");
  clearTimeout(timer);
  session = { token: result.access_token, expires, link: dev ? undefined : new AssistantLink() };
  if (expires !== Infinity) timer = setTimeout(clearSession, expires - Date.now());
  listeners.forEach(fn => fn());
}
