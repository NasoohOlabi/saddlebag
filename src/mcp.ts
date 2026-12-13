import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { auth, historyScope, mcpScope, resource } from "./auth.ts";
import { activeMcpConsent } from "./consent.ts";
import { ledgerTools } from "./ledger-tools.ts";

const asText = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});

export const handleMcp = requireMcpAuth(auth, async (request, claims) => {
  const owner = claims.sub;
  const clientId = claims.azp;
  if (typeof owner !== "string" || typeof clientId !== "string" || !(await activeMcpConsent(owner, clientId))) {
    return new Response(null, { status: 403 });
  }
  const historyTools = new Set(["search_ledger", "list_imported_sheets", "read_imported_sheet"]);
  const canReadHistory = typeof claims.scope === "string" && claims.scope.split(" ").includes(historyScope) &&
    await activeMcpConsent(owner, clientId, historyScope);

  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "saddlebag", title: "خرج", version: "0.1.0" });
    for (const [name, tool] of Object.entries(ledgerTools(owner))) {
      if (historyTools.has(name) && !canReadHistory) continue;
      server.registerTool(name, {
        description: tool.description,
        annotations: { readOnlyHint: true, openWorldHint: name.endsWith("exchange_rate") },
        inputSchema: tool.schema,
      }, async (input: unknown) => asText(await tool.run(input)));
    }
    return server;
  }, { legacy: "stateless" });

  return handler.fetch(request);
}, { resource, requiredScopes: [mcpScope], challengeScopes: ["openid", mcpScope] });
