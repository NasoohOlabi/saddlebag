import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = process.argv[2] ?? "http://127.0.0.1:55373";
const mcp = origin + "/mcp";
const prefix = "/api/auth";
const unique = randomBytes(6).toString("hex");
const password = randomBytes(24).toString("base64url");
const cookie = response => response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");

function request(path, { method = "GET", data, session, foreignOrigin, headers, manual } = {}) {
  return fetch(origin + path, {
    method,
    redirect: manual ? "manual" : "follow",
    headers: {
      ...(method === "GET" ? {} : { Origin: foreignOrigin ?? origin }),
      ...(data ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Cookie: session } : {}),
      ...headers,
    },
    body: data ? JSON.stringify(data) : undefined,
  });
}

for (const path of ["/", "/agent", "/accounts", "/transactions", "/gold", "/imports", "/settings", "/health", "/manifest.webmanifest", "/sw.js", "/favicon.svg", "/icon-192.png", "/icon-512.png"]) {
  assert.equal((await request(path)).status, 200, path);
}
assert.equal((await request("/api/dashboard")).status, 401);
assert.equal((await request("/api/archive")).status, 401);
assert.equal((await request("/api/agent")).status, 401);
const denied = await request("/mcp", { method: "POST", data: {} });
assert.equal(denied.status, 401);
const challenge = denied.headers.get("www-authenticate");
assert.match(challenge, /resource_metadata/);
const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
assert.ok(metadataUrl);
const metadata = await (await fetch(metadataUrl)).json();
assert.equal(metadata.resource, mcp);
const authMetadata = await (await request("/.well-known/oauth-authorization-server/api/auth")).json();
assert.ok(authMetadata.registration_endpoint);
assert.equal((await request("/telegram/webhook", { method: "POST", data: {} })).status, 404);
if (process.argv.includes("--anonymous")) {
  console.info("Production routes, install assets, OAuth discovery and anonymous access controls passed.");
  process.exit();
}

const users = [];
for (const label of ["owner", "other"]) {
  const email = label + "-" + unique + "@example.org";
  const response = await request(prefix + "/sign-up/email", { method: "POST", data: { email, password, name: label } });
  assert.equal(response.status, 200);
  const session = cookie(response);
  assert.ok(session);
  users.push({ email, session });
}
const [owner, other] = users;
const entry = { kind: "transaction", date: "2026-01-02", account: "Cash USD", amount: 25.25, currency: "USD", category: "Income", description: unique };
const blocked = await request("/api/entries", { method: "POST", data: entry, session: owner.session, foreignOrigin: "https://example.net" });
assert.equal(blocked.status, 403);
const created = await request("/api/entries", { method: "POST", data: entry, session: owner.session });
assert.equal(created.status, 201);
const { id } = await created.json();
const estimate = { ...entry, dateBasis: "posted", amount: 25.5, amountEstimated: true, note: "Receipt pending" };
const change = { previous: entry, updated: estimate };
assert.equal((await request("/api/entries/" + id, { method: "PATCH", data: change, session: other.session })).status, 409);
assert.equal((await request("/api/entries/" + id, { method: "PATCH", data: change, session: owner.session })).status, 204);
assert.equal((await request("/api/entries/" + id, { method: "PATCH", data: change, session: owner.session })).status, 409);
const estimated = await (await request("/api/dashboard", { session: owner.session })).json();
assert.deepEqual(estimated.entries[0].entry, estimate);
assert.deepEqual(estimated.book[0], { account: "Cash USD", currency: "USD", amount: 25.5, includesEstimate: true });
assert.equal((await request("/api/entries/" + id, {
  method: "PATCH", data: { previous: estimate, updated: entry }, session: owner.session,
})).status, 204);
assert.equal((await request("/api/entries/" + id, { method: "DELETE", session: other.session })).status, 404);
assert.equal((await (await request("/api/dashboard", { session: other.session })).json()).entries.length, 0);
assert.deepEqual((await (await request("/api/dashboard", { session: owner.session })).json()).book[0],
  { account: "Cash USD", currency: "USD", amount: 25.25 });
const gold = { kind: "gold", description: "Synthetic lot", grams: 10, karat: "24K", purchasedOn: null, recordedOn: "2026-01-02", costUsd: 1000 };
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Damascus" }).format(new Date());
const quote = { kind: "quote", date: today, karat: "24K", usdPerGram: 80 };
for (const data of [gold, quote]) {
  assert.equal((await request("/api/entries", { method: "POST", data, session: owner.session })).status, 201);
}
const valuations = (await (await request("/api/dashboard", { session: owner.session })).json()).gold;
assert.equal(valuations[0].valueUsd, 800);
assert.equal(valuations[0].changeUsd, -200);
assert.equal(valuations[0].lot.purchasedOn, null);

const redirect = "http://127.0.0.1:55991/oauth/callback";
const registered = await fetch(authMetadata.registration_endpoint, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ client_name: "Saddlebag verification", redirect_uris: [redirect],
    grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "openid ledger:read ledger:history" }),
});
assert.ok(registered.ok, "OAuth registration status " + registered.status);
const { client_id } = await registered.json();
assert.ok(client_id);

async function connect(user, history = false) {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const params = new URLSearchParams({ client_id, redirect_uri: redirect, response_type: "code", scope: "openid ledger:read" + (history ? " ledger:history" : ""),
    resource: mcp, state: "verify", code_challenge_method: "S256", code_challenge: challenge });
  const initial = await request(prefix + "/oauth2/authorize?" + params, {
    session: user.session, manual: true, headers: { Accept: "text/html" },
  });
  const consentLocation = initial.headers.get("location") ?? (await initial.json()).url;
  assert.ok(consentLocation, "OAuth authorize status " + initial.status);
  const consent = new URL(consentLocation, origin);
  assert.equal(consent.pathname, "/consent");
  const query = consent.search.slice(1);
  const preview = await request("/api/connections/consent-preview", { method: "POST", session: user.session, data: { query } });
  assert.equal(preview.status, 200, "consent preview");
  assert.deepEqual(await preview.json(), { name: "Saddlebag verification", history });
  const approval = await request(prefix + "/oauth2/consent", {
    method: "POST", data: { accept: true, oauth_query: query }, session: user.session, manual: true,
  });
  assert.ok(approval.ok || approval.status === 302, "OAuth approval status " + approval.status);
  const target = new URL(approval.headers.get("location") ?? (await approval.json()).url);
  const code = target.searchParams.get("code");
  assert.ok(code, target.searchParams.get("error"));
  const exchange = await fetch(authMetadata.token_endpoint, {
    method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", client_id,
      redirect_uri: redirect, code, code_verifier: verifier, resource: mcp }),
  });
  assert.ok(exchange.ok, "OAuth exchange status " + exchange.status);
  const { access_token } = await exchange.json();
  assert.ok(access_token);
  const transport = new StreamableHTTPClientTransport(new URL(mcp), {
    requestInit: { headers: { Authorization: "Bearer " + access_token } },
  });
  const client = new Client({ name: "saddlebag-verifier", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

const first = await connect(owner, true);
const second = await connect(other);
assert.ok((await first.listTools()).tools.some(tool => tool.name === "get_balances"));
assert.ok((await first.listTools()).tools.some(tool => tool.name === "read_imported_sheet"));
assert.ok(!(await second.listTools()).tools.some(tool => tool.name === "read_imported_sheet"));
const found = await first.callTool({ name: "search_ledger", arguments: { query: unique } });
assert.equal(JSON.parse(found.content[0].text).records[0].id, id);
const firstBalance = await first.callTool({ name: "get_balances", arguments: {} });
const secondBalance = await second.callTool({ name: "get_balances", arguments: {} });
assert.match(firstBalance.content[0].text, /25\.25/);
assert.deepEqual(JSON.parse(secondBalance.content[0].text).book, []);
assert.equal((await request("/api/connections/mcp/" + client_id, { method: "DELETE", session: owner.session })).status, 204);
await assert.rejects(first.callTool({ name: "get_balances", arguments: {} }));
const otherAfterRevoke = await second.callTool({ name: "get_balances", arguments: {} });
assert.deepEqual(JSON.parse(otherAfterRevoke.content[0].text).book, []);
await first.close();
await second.close();
console.info("Two-account web and MCP isolation, write validation, OAuth PKCE and consent, gold valuation, and PWA assets passed.");
