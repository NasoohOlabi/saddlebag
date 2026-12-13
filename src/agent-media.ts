export const attachmentLimit = 8 * 1024 * 1024;
export const imageTypes = ["image/jpeg", "image/png", "image/webp"];
export const audioTypes = ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav",
  "audio/x-wav", "audio/webm", "audio/ogg", "audio/opus", "audio/flac", "audio/x-flac", "video/webm", "video/mp4"];
export const mediaAccept = [...imageTypes, ...audioTypes.filter(type => !type.startsWith("video/")),
  ".jpg", ".jpeg", ".png", ".webp", ".mp3", ".m4a", ".mp4", ".wav", ".webm", ".ogg", ".oga", ".opus", ".flac"].join(",");

export function attachmentType(file: File) {
  const type = file.type.split(";")[0];
  if (type === "application/ogg" || type === "audio/x-ogg") return "audio/ogg";
  if (type === "audio/vnd.wave") return "audio/wav";
  if (imageTypes.includes(type) || audioTypes.includes(type)) return type;
  if (type !== "" && type !== "application/octet-stream") return null;
  const extension = file.name.split(".").pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp3: "audio/mpeg",
    m4a: "audio/mp4", mp4: "audio/mp4", wav: "audio/wav", webm: "audio/webm", ogg: "audio/ogg",
    oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
  };
  return extension ? byExtension[extension] ?? null : null;
}
