import { gzipSync, strToU8, zlibSync } from "fflate";
import { vocabulary, type AssistantRequest } from "./assistant-protocol.ts";

const common = strToU8(vocabulary);
const windowSize = 32768;

// Expo fetch sends raw ArrayBuffers. Avoid copying large photos unless the view has unused bytes.
export function uploadBuffer(bytes: Uint8Array) {
  return bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength
    ? bytes.buffer : bytes.slice().buffer;
}

type Base = { key: string; dictionary: Uint8Array; expires: number };

function encode(source: Uint8Array, photo: boolean, base?: Base) {
  // Already compressed images dominate these uploads. Never retain one as
  // a dictionary or spend a second pass trying to compress the image.
  if (photo) return { body: gzipSync(source, { level: 6, mtime: 0 }), encoding: "gzip" };
  const body = zlibSync(source, { level: 6, dictionary: common });
  if (base) {
    const linked = zlibSync(source, { level: 6, dictionary: base.dictionary });
    // Include the additional header when deciding whether linking saves bytes.
    if (linked.length + ("Saddlebag-Base: " + base.key + "\r\n").length < body.length)
      return { body: linked, encoding: "deflate", key: base.key };
  }
  return { body, encoding: "deflate" };
}

// One link belongs to one signed-in installation. Its bytes never go to
// storage. Only Kestrel can acknowledge a usable text-only chat base.
export class AssistantLink {
  private base?: Base;
  private legacyUntil = 0;

  clear() { this.base = undefined; }

  async post(payload: AssistantRequest, signal: AbortSignal,
    send: (body: ArrayBuffer, headers: Record<string, string>) => Promise<Response>, legacy: () => Promise<Response>) {
    if (signal.aborted) throw new Error("Cancelled");
    if (Date.now() < this.legacyUntil) return legacy();
    const source = strToU8(JSON.stringify(payload));
    const photo = payload.profile === "photo" || payload.profile === "receipt";
    const chat = "date" in payload;
    if (this.base && Date.now() >= this.base.expires) this.clear();
    let base = chat ? this.base : undefined;
    for (;;) {
      const encoded = encode(source, photo, base);
      const response = await send(uploadBuffer(encoded.body), {
        "Content-Encoding": encoded.encoding,
        ...(encoded.key && { "Saddlebag-Base": encoded.key }),
      });
      if (signal.aborted) throw new Error("Cancelled");
      const key = response.headers.get("Saddlebag-Base");
      // Both signals are emitted before a generation. A timeout, an upstream
      // failure or an interrupted download must never replay a paid request.
      if (encoded.key && response.status === 409 && key === "missing") {
        await response.text();
        if (signal.aborted) throw new Error("Cancelled");
        if (this.base === base) this.clear();
        base = undefined;
        continue;
      }
      // Old Kestrel returns its plain 404 before assigning a request ID.
      if (response.status === 404 && !response.headers.has("X-Request-ID") && await response.text() === "Not Found\n") {
        if (signal.aborted) throw new Error("Cancelled");
        this.clear();
        this.legacyUntil = Date.now() + 300_000;
        return legacy();
      }
      if (response.ok && chat && key && /^[A-Za-z0-9_-]{16}$/.test(key)) {
        const tail = source.subarray(-windowSize);
        const dictionary = new Uint8Array(Math.min(windowSize, common.length + tail.length));
        const prefix = dictionary.length - tail.length;
        dictionary.set(common.subarray(common.length - prefix));
        dictionary.set(tail, prefix);
        this.base = { key, dictionary, expires: Date.now() + 90_000 };
      }
      return response;
    }
  }
}
