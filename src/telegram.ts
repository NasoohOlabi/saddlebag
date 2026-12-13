import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { agentConfigured, sendAgentMessage } from "./agent.ts";
import { attachmentLimit } from "./agent-media.ts";
import { config, origin } from "./auth.ts";
import { addEntry, dashboard, inTransaction, lockLedger, pool } from "./db.ts";
import { transaction } from "./ledger.ts";
import { AgentError } from "./openai-agent.ts";

const digest = (text: string) => createHash("sha256").update(text).digest();
export const telegramEnabled = Boolean(config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_WEBHOOK_SECRET && config.TELEGRAM_BOT_NAME);
export const telegramBot = config.TELEGRAM_BOT_NAME;

export async function makeTelegramCode(owner: string) {
  const code = randomBytes(24).toString("base64url");
  await pool.query(`
    INSERT INTO telegram_code (owner,digest,expires_at) VALUES ($1,$2,now()+interval '10 minutes')
    ON CONFLICT (owner) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at
  `, [owner, digest(code).toString("hex")]);
  return "https://t.me/" + telegramBot + "?start=" + code;
}

export async function disconnectTelegram(owner: string) {
  await pool.query("WITH void AS (DELETE FROM telegram_code WHERE owner=$1) DELETE FROM telegram_link WHERE owner=$1", [owner]);
}

export async function telegramLinked(owner: string) {
  return (await pool.query("SELECT 1 FROM telegram_link WHERE owner=$1", [owner])).rowCount === 1;
}

const telegramFile = z.object({ file_id: z.string().max(512), file_size: z.number().optional(), file_name: z.string().max(180).optional() });
const updateSchema = z.object({
  update_id: z.number().int().nonnegative(),
  message: z.object({
    chat: z.object({ id: z.number().int(), type: z.literal("private") }),
    text: z.string().max(4096).optional(),
    caption: z.string().max(1024).optional(),
    photo: z.array(telegramFile).max(15).optional(),
    voice: telegramFile.optional(),
    audio: telegramFile.optional(),
  }),
});
const format = (currency: string, value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + currency;
const damascusDate = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Damascus", dateStyle: "short" }).format(new Date());

async function reply(chat: string, text: string) {
  const result = await fetch("https://api.telegram.org/bot" + config.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, protect_content: true }),
    signal: AbortSignal.timeout(8000),
  });
  if (!result.ok && result.status !== 403) throw new Error("Telegram reply failed");
}

async function downloadAttachment(file: z.infer<typeof telegramFile>, defaultName: string) {
  const tooLarge = () => new AgentError("Attach a file up to 8 MB.", 413);
  if ((file.file_size ?? 0) > attachmentLimit) throw tooLarge();
  const telegram = "https://api.telegram.org";
  const signal = AbortSignal.timeout(15000);
  const result = await fetch(telegram + "/bot" + config.TELEGRAM_BOT_TOKEN + "/getFile", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file_id: file.file_id }),
    signal, redirect: "error",
  });
  const data = z.object({ ok: z.literal(true), result: z.object({ file_path: z.string().regex(/^[\w/-]+\.[\w]+$/) }) })
    .safeParse(await result.json());
  if (!data.success) throw new AgentError("Telegram couldn’t open that attachment.", 422);
  const download = await fetch(telegram + "/file/bot" + config.TELEGRAM_BOT_TOKEN + "/" + data.data.result.file_path,
    { signal, redirect: "error" });
  if (!download.ok || !download.body) throw new AgentError("Telegram couldn’t download that attachment.", 422);
  if (Number(download.headers.get("content-length")) > attachmentLimit) {
    await download.body.cancel();
    throw tooLarge();
  }
  const reader = download.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > attachmentLimit) { await reader.cancel(); throw tooLarge(); }
    chunks.push(Uint8Array.from(value));
  }
  const pathName = data.data.result.file_path.split("/").pop();
  return new File(chunks, file.file_name ?? pathName ?? defaultName);
}

export async function telegramWebhook(request: Request) {
  const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  const secret = config.TELEGRAM_WEBHOOK_SECRET;
  if (!telegramEnabled || !secret || !timingSafeEqual(digest(supplied), digest(secret))) {
    return new Response(null, { status: 404 });
  }
  const update = updateSchema.safeParse(await request.json().catch(() => null));
  if (!update.success) return new Response(null, { status: 200 });

  const { update_id, message } = update.data;
  const chat = String(message.chat.id);
  const text = (message.text ?? message.caption ?? "").trim();
  const start = /^\/start(?:@\w+)? ([\w-]{32})$/.exec(text);
  if (start) {
    const linked = await pool.query(`
      WITH redeemed AS (
        DELETE FROM telegram_code
        WHERE digest=$1 AND expires_at>now() RETURNING owner
      )
      INSERT INTO telegram_link (owner,chat_id) SELECT owner,$2 FROM redeemed
      ON CONFLICT DO NOTHING RETURNING owner
    `, [digest(start[1]).toString("hex"), chat]);
    await reply(chat, linked.rowCount ? "خرج is linked. Use /balance, /gold or /help." : "This link has expired or a chat is already linked. Open خرج to manage the connection.");
    return new Response(null, { status: 200 });
  }

  const result = await pool.query("SELECT owner FROM telegram_link WHERE chat_id=$1", [chat]);
  const owner = result.rows[0]?.owner;
  if (typeof owner !== "string") {
    await reply(chat, "Link this chat in خرج under Connections.");
    return new Response(null, { status: 200 });
  }
  const ask = /^\/ask(?:@\w+)?(?:\s+|$)/i;
  const photo = message.photo?.at(-1);
  const media = photo ?? message.voice ?? message.audio;
  if (ask.test(text) || media) {
    if (!await agentConfigured(owner)) {
      await reply(chat, "Connect your OpenAI key in Agent settings: " + origin + "/agent");
      return new Response(null, { status: 200 });
    }
    const prompt = text.replace(ask, "").trim();
    if (!prompt && !media) {
      await reply(chat, "Send /ask followed by a question, or send a picture or voice message.");
      return new Response(null, { status: 200 });
    }
    const claimed = await pool.query("INSERT INTO telegram_updates(update_id) VALUES ($1) ON CONFLICT DO NOTHING", [update_id]);
    if (claimed.rowCount) {
      let response: string;
      try {
        const file = media ? await downloadAttachment(media, photo ? "image.jpg" : "recording.ogg") : undefined;
        const state = await sendAgentMessage(owner, prompt, file);
        const tail = state.draft?.status === "pending" ? "\n\nReview the ledger changes here: " + origin + "/agent" : "";
        response = (state.messages.at(-1)?.text ?? "No reply was returned.").slice(0, 3900 - tail.length) + tail;
      } catch (error) {
        response = error instanceof AgentError ? error.message : "The agent couldn’t complete that message. Try again.";
      }
      await reply(chat, response);
    }
  } else if (text === "/balance") {
    const { balances, book } = await dashboard(owner);
    const counted = balances.map(item => item.account + " · " + format(item.currency, item.amount) + " · " + item.date);
    const calculated = book.map(item => item.account + " · " + (item.includesEstimate ? "≈ " : "") + format(item.currency, item.amount));
    const lines = [...(counted.length ? ["Last counted", ...counted] : []), ...(calculated.length ? ["Ledger totals", ...calculated] : [])];
    await reply(chat, (lines.join("\n") || "No balances recorded.").slice(0, 4000));
  } else if (text === "/gold") {
    const { gold } = await dashboard(owner);
    const lines = gold.map(({ lot, quote, valueUsd, changeUsd }) =>
      lot.description + " · cost " + (lot.costUsd === null ? "unknown" : format("USD", lot.costUsd)) +
      (valueUsd === null ? "" : " · estimated value " + format("USD", valueUsd)) +
      (changeUsd === null ? "" : " · change " + format("USD", changeUsd)) +
      (quote ? " · " + quote.date : ""));
    await reply(chat, (lines.join("\n") || "No gold lots recorded.").slice(0, 4000));
  } else {
    const command = /^\/(expense|income) (\d+(?:\.\d{1,2})?) (USD|SYP) (cash|shamcash) (.{1,180})$/i.exec(text);
    const chatCurrency = command?.[3]?.toUpperCase();
    const chatAccount = command?.[4]?.toLowerCase();
    if (!command || (chatAccount === "shamcash" && chatCurrency !== "USD")) {
      await reply(chat, "/balance\n/gold\n/expense 12.50 USD cash Groceries\n/income 100 USD shamcash Freelance\n/ask Show my latest salary payment\nUse cash for new SYP.");
      return new Response(null, { status: 200 });
    }

    const isExpense = command[1].toLowerCase() === "expense";
    const parsed = transaction.safeParse({
      kind: "transaction",
      date: damascusDate(),
      description: command[5],
      amount: Number(command[2]) * (isExpense ? -1 : 1),
      currency: chatCurrency,
      account: chatAccount === "shamcash" ? "ShamCash" : "Cash " + chatCurrency,
      category: isExpense ? "Expense" : "Income",
    });
    if (!parsed.success) {
      await reply(chat, "Use a positive amount and add a description.");
      return new Response(null, { status: 200 });
    }
    const saved = await inTransaction(async connection => {
      await lockLedger(owner, connection);
      const received = await connection.query("INSERT INTO telegram_updates(update_id) VALUES ($1) ON CONFLICT DO NOTHING", [update_id]);
      if (!received.rowCount) return false;
      await addEntry(owner, parsed.data, undefined, connection);
      return true;
    });
    if (saved) {
      await reply(chat, "Recorded " + format(parsed.data.currency, parsed.data.amount) + " · " + parsed.data.description);
    }
  }
  return new Response(null, { status: 200 });
}
