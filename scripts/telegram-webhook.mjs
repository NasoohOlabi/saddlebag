import { readFile } from "node:fs/promises";

const [action, tokenFile] = process.argv.slice(2);
try {
  const token = (tokenFile ? await readFile(tokenFile, "utf8") : process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!/^\d+:[\w-]{25,}$/.test(token)) throw new Error("Provide a BotFather token");
  if (!process.env.APP_URL) throw new Error("Set APP_URL");
  const url = new URL("/telegram/webhook", process.env.APP_URL).href;
  const call = async (method, body) => {
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error("Telegram " + method + " returned status " + response.status);
    return data.result;
  };
  const [identity, current] = await Promise.all([call("getMe"), call("getWebhookInfo")]);
  if (current.url && current.url !== url) throw new Error("This bot already has a webhook for another service");
  if (action === "register") {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret || !/^[\w-]{32,256}$/.test(secret)) throw new Error("Set TELEGRAM_WEBHOOK_SECRET");
    await call("setWebhook", { url, secret_token: secret, allowed_updates: ["message"] });
    const status = await call("getWebhookInfo");
    if (status.url !== url) throw new Error("Webhook verification failed");
    process.stdout.write(JSON.stringify({ username: identity.username, url: status.url, pending: status.pending_update_count }) + "\n");
  } else {
    if (action !== "inspect") throw new Error("Use inspect or register");
    process.stdout.write(identity.username + "\n");
  }
} catch (error) {
  console.error(error instanceof Error && !error.cause ? error.message : "Could not reach Telegram");
  process.exitCode = 1;
}
