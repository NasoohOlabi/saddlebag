import { z } from "zod";

const origin = "https://kestrel-667f9182.up.railway.app";
export const responsesUrl = origin + "/v1/responses";
const grant = z.object({
  access_token: z.string().regex(/^[A-Za-z0-9._-]+$/),
  expires_in: z.number().int().min(10).max(900),
  token_type: z.literal("Bearer"),
});

let session: { token: string; expires: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function accessToken() {
  return session && session.expires > Date.now() ? session.token : undefined;
}
export function signOut() {
  clearTimeout(timer);
  session = undefined;
  listeners.forEach(fn => fn());
}
export function rejectSession(token: string) {
  if (session?.token === token) signOut();
  return "Session expired. Sign in to Kestrel again in Settings.";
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
  const expires = start + result.expires_in * 1000 - 5000;
  if (expires <= Date.now()) throw new Error("Expired token");
  clearTimeout(timer);
  session = { token: result.access_token, expires };
  timer = setTimeout(signOut, expires - Date.now());
  listeners.forEach(fn => fn());
}
