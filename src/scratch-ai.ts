import { extraction, transcription } from "./assistant-protocol.ts";
import { postAssistant, rejectSession } from "./kestrel.ts";
import { z } from "zod";
import { ChatError, model } from "./agent.ts";
import type { Transaction } from "./ledger.ts";

export const ocrModelKey = "scratch.ocrModel";
export const ocrModels = ["gpt-6-luna", "gpt-6.1-terra"] as const;
export function selectedOcr(saved?: string | null) {
  return ocrModels.find(id => id === saved) ?? ocrModels[0];
}

export async function parseScratch(token: string, note: { text: string; created: string }, images: string[],
  signal: AbortSignal, { request = fetch, ocrModel, transcriptOnly = false }: {
    request?: typeof fetch; ocrModel?: string | null; transcriptOnly?: boolean;
  } = {}) {
  const selected = images.length ? selectedOcr(ocrModel) : model;
  if (signal.aborted) throw new Error("Cancelled");
  const response = await postAssistant({ token, signal, request }, {
    profile: transcriptOnly ? images.length ? "receipt" : "transcript" : images.length ? "photo" : "scratch",
    model: selected,
    input: [{ role: "user", content: [
      { type: "input_text", text: JSON.stringify({ captured: note.created, text: note.text }) },
      ...images.map(image_url => ({ type: "input_image", image_url, detail: "high" })),
    ] }],
  });
  if (signal.aborted) throw new Error("Cancelled");
  if (!response.ok) throw new ChatError(response.status === 401 ? rejectSession(token) :
    response.status === 429 ? "Request limit reached. Try again later." :
    images.length && [400, 413].includes(response.status)
      ? "Image request failed (" + response.status + "). Try a smaller crop or a better connection." :
    images.length && [403, 404].includes(response.status)
      ? "OpenAI rejected the image request. Check API access for " + selected + " (" + response.status + ")." :
    "OpenAI could not read this note (" + response.status + "). Try again later.");
  const body = await response.json();
  if (signal.aborted) throw new Error("Cancelled");
  if (body.status !== "completed") throw new ChatError("Incomplete transcription. Try a smaller image.");
  const message = body.output.find((item: { type: string }) => item.type === "message");
  const data = JSON.parse(message.content[0].text);
  if (transcriptOnly) return { transcript: transcription.parse(data).transcript };
  const { transcript, transaction: t } = extraction.parse(data);
  if (!t) return { transcript };
  const draft: Partial<Transaction> = {
    kind: "transaction", description: t.description.slice(0, 180), account: t.account?.trim().slice(0, 180),
    currency: t.currency ?? undefined, category: t.category,
    date: z.iso.date().safeParse(t.date).data ?? note.created.slice(0, 10),
    time: z.iso.time({ precision: -1 }).safeParse(t.time).data ?? (t.date ? undefined : note.created.slice(11, 16)),
    amount: t.amount == null ? undefined : t.category === "Expense" ? -Math.abs(t.amount) :
      t.category === "Income" ? Math.abs(t.amount) : t.amount,
  };
  return { transcript, draft };
}
