import { applicationId } from "expo-application";
import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytesAsync } from "expo-crypto";
import { openAuthSessionAsync } from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { accessToken, authorize, subscribe } from "./kestrel.ts";

export function useSignedIn() {
  return useSyncExternalStore(subscribe, () => !!accessToken());
}

async function nonce() {
  return Array.from(await getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function signIn() {
  const verifier = await nonce();
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 });
  const challenge = hash.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await authorize(applicationId === "com.nasooholabi.saddlebag", await nonce(), verifier, challenge,
    async (url, redirect) => {
      const result = await openAuthSessionAsync(url, redirect);
      return result.type === "success" ? result.url : undefined;
    });
}
