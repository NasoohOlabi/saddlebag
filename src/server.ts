import { pages } from "./routes.ts";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { stream } from "hono/streaming";
import { z } from "zod";
import { agentView, choiceSchema, clearAgentHistory, resolveAgentDraft, saveAgentSettings, sendAgentMessage, settingsSchema } from "./agent.ts";
import { attachmentLimit } from "./agent-media.ts";
import { auth, config, historyScope, initialize, origin } from "./auth.ts";
import { startGoldUpdates } from "./gold-prices.ts";
import { connectionsFor, revokeMcpConsent } from "./consent.ts";
import { addEntry, archives, dashboard, deleteEntry, editTransaction, pool, settleIncome } from "./db.ts";
import { usdSypRate } from "./exchange-rate.ts";
import { entry, transaction } from "./ledger.ts";
import { handleMcp } from "./mcp.ts";
import { AgentError } from "./openai-agent.ts";
import { disconnectTelegram, makeTelegramCode, telegramEnabled, telegramLinked, telegramWebhook } from "./telegram.ts";

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;
const app = new Hono<{ Variables: { session: Session } }>();
app.use("*", secureHeaders({
  referrerPolicy: "no-referrer",
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    connectSrc: ["'self'"],
    imgSrc: ["'self'", "data:", "blob:"],
    mediaSrc: ["'self'", "blob:"],
    fontSrc: ["'self'"],
    manifestSrc: ["'self'"],
    workerSrc: ["'self'"],
    formAction: ["'self'"],
    baseUri: ["'none'"],
    frameAncestors: ["'none'"],
  },
}));
const defaultBodyLimit = bodyLimit({ maxSize: 64 * 1024 });
app.use("*", (c, next) => c.req.path === "/api/agent/message" && c.req.method === "POST" ? next() : defaultBodyLimit(c, next));
app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});
app.use("/mcp", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const caller = c.req.header("origin");
  if (caller && caller !== origin) return c.text("Forbidden", 403);
  await next();
});

app.get("/health", async c => {
  await pool.query("SELECT 1");
  return c.json({ status: "ok" });
});
app.on(["GET", "POST"], "/api/auth/*", c => auth.handler(c.req.raw));
app.get("/.well-known/*", c => auth.handler(c.req.raw));
app.all("/mcp", c => handleMcp(c.req.raw));
app.post("/telegram/webhook", c => telegramWebhook(c.req.raw));

app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.header("origin") !== origin) return c.json({ error: "Forbidden" }, 403);
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Sign in first." }, 401);
  c.set("session", session);
  await next();
});
app.get("/api/dashboard", async c => c.json(await dashboard(c.get("session").user.id)));
app.get("/api/exchange-rate", async c => c.json(await usdSypRate()));
app.get("/api/archive", async c => c.json(await archives(c.get("session").user.id)));
app.get("/api/agent", async c => c.json(await agentView(c.get("session").user.id)));
app.patch("/api/agent/settings", async c => {
  const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Check the model, reasoning level and agent settings." }, 400);
  return c.json(await saveAgentSettings(c.get("session").user.id, parsed.data));
});
app.delete("/api/agent/history", async c => c.json(await clearAgentHistory(c.get("session").user.id)));
app.post("/api/agent/draft/:id", async c => {
  const id = z.uuid().safeParse(c.req.param("id"));
  const decision = z.object({ approve: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!id.success || !decision.success) return c.json({ error: "Invalid proposal review." }, 400);
  return c.json(await resolveAgentDraft(c.get("session").user.id, id.data, decision.data.approve));
});
app.post("/api/agent/message", bodyLimit({
  maxSize: attachmentLimit + 32 * 1024,
  onError: c => c.json({ error: "Attach a file up to 8 MB." }, 413),
}), async c => {
  const form = await c.req.formData().catch(() => null);
  const text = z.string().trim().max(8000).safeParse(form?.get("text") ?? "");
  const file = form?.get("attachment");
  const choice = choiceSchema.optional().safeParse(form?.has("model") || form?.has("effort")
    ? { model: form.get("model"), effort: form.get("effort") } : undefined);
  if (!choice.success) return c.json({ error: "Choose a supported model and reasoning level." }, 400);
  if (!form || !text.success || (!text.data && !(file instanceof File))) {
    return c.json({ error: "Write a message up to 8,000 characters or attach a file." }, 400);
  }
  const owner = c.get("session").user.id;
  c.header("Content-Type", "application/x-ndjson; charset=UTF-8");
  c.header("X-Accel-Buffering", "no");
  return stream(c, async output => {
    const cancellation = new AbortController();
    output.onAbort(() => cancellation.abort());
    const send = (event: object) => output.writeln(JSON.stringify(event));
    try {
      const state = await sendAgentMessage(owner, text.data, file instanceof File ? file : undefined, message => {
        void send({ type: "progress", message });
      }, cancellation.signal, choice.data);
      await send({ type: "done", state });
    } catch (error) {
      if (!(error instanceof AgentError)) console.error(JSON.stringify({ event: "agent_error", error: error instanceof Error ? error.name : "unknown" }));
      await send({ type: "error", message: error instanceof AgentError ? error.message : "The agent couldn’t complete that message." });
    }
  });
});
app.get("/api/export", async c => {
  const id = c.get("session").user.id;
  c.header("Content-Disposition", 'attachment; filename="saddlebag-export.json"');
  return c.json({ ledger: await dashboard(id), imports: await archives(id) });
});
app.post("/api/entries", async c => {
  const parsed = entry.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Check the amount, date and account." }, 400);
  return c.json({ id: await addEntry(c.get("session").user.id, parsed.data) }, 201);
});
app.patch("/api/entries/:id", async c => {
  const id = z.uuid().safeParse(c.req.param("id"));
  const change = z.object({ previous: transaction, updated: transaction }).safeParse(await c.req.json().catch(() => null));
  if (!id.success || !change.success) return c.json({ error: "Check the amount, date and account." }, 400);
  const { previous, updated } = change.data;
  if (!(await editTransaction(c.get("session").user.id, id.data, previous, updated))) {
    return c.json({ error: "This entry changed or is unavailable. Reload the ledger and try again." }, 409);
  }
  return c.body(null, 204);
});
app.delete("/api/entries/:id", async c => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success || !(await deleteEntry(c.get("session").user.id, id.data))) return c.json({ error: "Entry not found." }, 404);
  return c.body(null, 204);
});
app.post("/api/entries/:id/settle", async c => {
  const id = z.uuid().safeParse(c.req.param("id"));
  const input = z.object({ date: z.iso.date(), account: z.string().trim().min(1).max(180) }).safeParse(await c.req.json().catch(() => null));
  if (!id.success || !input.success) return c.json({ error: "Enter the date received and the account." }, 400);
  const { date, account } = input.data;
  if (!(await settleIncome(c.get("session").user.id, id.data, date, account))) return c.json({ error: "Pending income not found." }, 404);
  return c.body(null, 204);
});
app.get("/api/connections", async c => c.json({
  telegramEnabled,
  telegramLinked: telegramEnabled && await telegramLinked(c.get("session").user.id),
  mcpClients: await connectionsFor(c.get("session").user.id),
}));
app.delete("/api/connections/mcp/:id", async c => {
  const clientId = z.string().min(1).max(2048).safeParse(c.req.param("id"));
  if (!clientId.success) return c.json({ error: "Unknown MCP client." }, 400);
  await revokeMcpConsent(c.get("session").user.id, clientId.data);
  return c.body(null, 204);
});
app.post("/api/connections/telegram", async c => {
  if (!telegramEnabled) return c.json({ error: "Telegram is unavailable." }, 503);
  const { session, user } = c.get("session");
  if (Date.now() - session.createdAt.getTime() > 900_000) return c.json({ error: "Sign in again before connecting Telegram." }, 403);
  return c.json({ url: await makeTelegramCode(user.id) });
});
app.delete("/api/connections/telegram", async c => {
  await disconnectTelegram(c.get("session").user.id);
  return c.body(null, 204);
});
app.post("/api/connections/consent-preview", async c => {
  const input = z.object({ query: z.string().max(8000) }).safeParse(await c.req.json().catch(() => null));
  if (!input.success || !(await verifyOAuthQueryParams(input.data.query, config.AUTH_SECRET))) {
    return c.json({ error: "Start the connection again in your MCP client." }, 400);
  }
  const params = new URLSearchParams(input.data.query);
  const client = await pool.query('SELECT name FROM "oauthClient" WHERE "clientId"=$1', [params.get("client_id")]);
  return c.json({ name: client.rows[0]?.name || params.get("client_id"), history: params.get("scope")?.split(" ").includes(historyScope) });
});

app.get("/mark.svg", c => c.redirect("/favicon.svg", 301));
app.get("/_build/assets/*", serveStatic({ root: "./dist/client" }));
for (const path of ["/manifest.webmanifest", "/sw.js", "/icon-192.png", "/icon-512.png", "/favicon.svg"]) {
  app.get(path, serveStatic({ root: "./dist/client" }));
}
for (const path of ["/sign-in", "/consent", "/activate", ...Object.keys(pages)]) {
  app.get(path, serveStatic({ path: "./dist/client/index.html" }));
}
app.onError((_error, c) => {
  if (_error instanceof AgentError) return c.json({ error: _error.message }, _error.status);
  console.error(JSON.stringify({ event: "request_error", method: c.req.method, error: _error.name }));
  return c.json({ error: "Couldn’t complete that request." }, 500);
});

await initialize();
startGoldUpdates();
serve({ fetch: app.fetch, hostname: "0.0.0.0", port: config.PORT });
console.info(JSON.stringify({ event: "saddlebag_ready", port: config.PORT }));
