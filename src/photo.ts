import { Image } from "react-native";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { randomUUID } from "expo-crypto";

export async function copyImage(uri: string, chat = false) {
  const size = await Image.getSize(uri);
  const jpg = await encode(uri, size, 2400, 0.88, SaveFormat.JPEG);
  const photo = (chat ? "chat-" : "scratch-") + randomUUID() + ".jpg";
  await jpg.move(new File(chat ? Paths.cache : Paths.document, photo));
  return photo;
}

async function encode(uri: string, { width, height }: { width: number; height: number },
  edge: number, compress: number, format: SaveFormat) {
  const context = ImageManipulator.manipulate(uri);
  try {
    if (Math.max(width, height) > edge) context.resize(width > height ? { width: edge } : { height: edge });
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format, compress });
      return new File(saved.uri);
    } finally { image.release(); }
  } finally { context.release(); }
}

// Keep the full local copy for review. Try smaller uploads from that source,
// never repeatedly encode an already reduced image. A long receipt still
// needs enough pixels across the paper to distinguish individual digits.
export async function uploadPhoto(file: File, signal?: AbortSignal) {
  const target = 48 * 1024;
  const temporary: File[] = [];
  let best = file;
  try {
    if (file.size > target) {
      const { width, height } = await Image.getSize(file.uri);
      const long = Math.max(width, height);
      const minimum = Math.min(long, Math.ceil(long * 700 / Math.min(width, height)));
      // At 4 kbit/s about 60 KB fit in the two-minute upload window,
      // including JSON and framing. WebP keeps small print clear on the last pass.
      const passes = [[1600, 0.74, SaveFormat.JPEG], [1280, 0.64, SaveFormat.JPEG], [1080, 0.36, SaveFormat.WEBP]] as const;
      for (const [edge, compress, format] of passes) {
        if (signal?.aborted) throw new Error("Cancelled");
        const candidate = await encode(file.uri, { width, height }, Math.max(edge, minimum), compress, format);
        temporary.push(candidate);
        if (candidate.size > 0 && candidate.size < best.size) best = candidate;
        if (best.size <= target) break;
      }
    }
    if (signal?.aborted) throw new Error("Cancelled");
    return (best.extension === ".webp" ? "data:image/webp;base64," : "data:image/jpeg;base64,") + await best.base64();
  } finally {
    for (const copy of temporary) {
      try { if (copy.exists) copy.delete(); } catch { /* Android may evict a cache file during cleanup. */ }
    }
  }
}
