import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { auth, mcpScope, resource } from "./auth.ts";
import { activeMcpConsent } from "./consent.ts";
import { dashboard, ledger } from "./db.ts";
import { usdSypRate } from "./exchange-rate.ts";

const asText = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});

export const handleMcp = requireMcpAuth(auth, async (request, claims) => {
  const owner = claims.sub;
  const clientId = claims.azp;
  if (typeof owner !== "string" || typeof clientId !== "string" || !(await activeMcpConsent(owner, clientId))) {
    return new Response(null, { status: 403 });
  }

  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "saddlebag", title: "خرج", version: "0.1.0" });
    server.registerTool("get_balances", {
      description: "Read the authorized account’s latest counted balances and transaction totals.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: z.object({}),
    }, async () => {
      const { balances, book } = await dashboard(owner);
      return asText({ balances, book });
    });
    server.registerTool("get_gold_positions", {
      description: "Read gold lots, purchase cost and dates, and estimated gain or loss at the saved dealer buyback rate.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: z.object({}),
    }, async () => asText((await dashboard(owner)).gold));
    server.registerTool("get_exchange_rate", {
      description: "Read the cached SP Today General USD-to-new-SYP dealer buy and sell rates and when they were fetched.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    }, async () => asText(await usdSypRate()));
    server.registerTool("list_transactions", {
      description: "Read the authorized account’s recent transactions by ledger date. Entries can include approximate dates, posting dates, and estimated amounts.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), limit: z.number().int().min(1).max(100).default(25) }),
    }, async ({ from, to, limit }) => {
      const entries = (await ledger(owner))
        .flatMap(({ entry }) => entry.kind === "transaction" && (!from || entry.date >= from) && (!to || entry.date <= to) ? [entry] : [])
        .sort((a, b) => b.date.localeCompare(a.date));
      return asText(entries.slice(0, limit));
    });
    return server;
  }, { legacy: "stateless" });

  return handler.fetch(request);
}, { resource, requiredScopes: [mcpScope], challengeScopes: ["openid", mcpScope] });
