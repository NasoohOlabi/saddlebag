import type * as Network from "expo-network";

type Connectivity = Pick<typeof Network, "getNetworkStateAsync" | "addNetworkStateListener">;
export class OfflineError extends Error {}

// Use Android's network signal, never a probe. Subscribe before checking so
// a reconnection while the asynchronous check is running cannot be missed.
async function connected(network: Connectivity, signal: AbortSignal, waiting: (value: boolean) => void) {
  if (signal.aborted) throw new Error("Cancelled");
  let subscription: ReturnType<Connectivity["addNetworkStateListener"]> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  let offline = false;
  let finished = false;
  let notified = false;
  try {
    await new Promise<void>((resolve, reject) => {
      cancel = () => reject(new Error("Cancelled"));
      signal.addEventListener("abort", cancel);
      timer = setTimeout(() => reject(new OfflineError("Offline")), 60_000);
      const update = ({ isConnected, type }: Network.NetworkState) => {
        if (finished) return;
        if (isConnected !== false || type === "UNKNOWN") resolve();
        else if (!offline && !signal.aborted) {
          offline = true;
          waiting(true);
        }
      };
      try {
        subscription = network.addNetworkStateListener(state => {
          notified = true;
          update(state);
        });
        network.getNetworkStateAsync().then(
          state => { if (!notified) update(state); },
          () => { if (!notified) resolve(); },
        );
      } catch {
        // Missing network-state permission should not block an actual request.
        resolve();
      }
    });
  } finally {
    finished = true;
    clearTimeout(timer);
    subscription?.remove();
    if (cancel) signal.removeEventListener("abort", cancel);
    if (offline) waiting(false);
  }
}

// There is no replay key on /v1/responses. A lost reply can still be billed.
// Wait *before* each upload, and let the user retry ambiguous failures.
export function connectedRequest(network: Connectivity, signal: AbortSignal,
  waiting: (value: boolean) => void, request = fetch): typeof fetch {
  return async (url, init) => {
    await connected(network, signal, waiting);
    if (signal.aborted) throw new Error("Cancelled");
    // Keep Stop connected through body consumption, even after fetch resolves.
    return request(url, { ...init, signal });
  };
}
