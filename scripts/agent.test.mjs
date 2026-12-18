import test from "node:test";
import assert from "node:assert/strict";
import { ask, ChatError, reviewMessage } from "../src/agent.ts";
import { ocrModels, selectedOcr, parseScratch } from "../src/scratch-ai.ts";
import { accessToken, authorize, restoreSession, signOut } from "../src/kestrel.ts";

test("Kestrel rejects wrong callbacks before exchanging a code", async () => {
  const code = "c".repeat(43);
  let exchanges = 0;
  for (const callback of [
    "app.saddlebag.dev:/oauth2redirect?state=ok",
    "app.saddlebag:/oauth2redirect?state=bad",
    "app.saddlebag:/oauth2redirect?state=ok&state=bad",
    "app.saddlebag:/oauth2redirect?state=ok&code=duplicate",
    "app.saddlebag:/oauth2redirect?state=ok&error=denied",
  ]) {
    await assert.rejects(authorize(false, "ok", "secret", "challenge",
      async () => callback + "&code=" + code, async () => { exchanges++; }), /Invalid callback/);
  }
  assert.equal(exchanges, 0);
});

test("Kestrel keeps PKCE verifier out of browser and clears rejected sessions", async t => {
  t.after(() => signOut());
  const code = "c".repeat(43);
  for (const dev of [true, false]) {
    const redirect = dev ? "app.saddlebag.dev:/oauth2redirect" : "app.saddlebag:/oauth2redirect";
    await authorize(dev, "state", "secret", "challenge", async (url, uri) => {
      assert.equal(uri, redirect);
      assert.doesNotMatch(url, /secret/);
      const { searchParams } = new URL(url);
      assert.equal(searchParams.get("code_challenge_method"), "S256");
      assert.equal(searchParams.get("code_challenge"), "challenge");
      assert.equal(searchParams.get("client_id"), dev ? "saddlebag-dev" : "saddlebag");
      return uri + "?state=state&code=" + code;
    }, async (url, options) => {
      assert.equal(url, "https://kestrel-667f9182.up.railway.app/oauth/token");
      const data = new URLSearchParams(options.body);
      assert.equal(data.get("code_verifier"), "secret");
      assert.equal(data.get("redirect_uri"), redirect);
      assert.equal(data.get("code"), code);
      return Response.json({ access_token: "test-token", expires_in: 900, token_type: "Bearer" });
    });
    assert.equal(accessToken(), "test-token");
    const request = async () => new Response(null, { status: 401 });
    const signal = new AbortController().signal;
    await assert.rejects(dev ? parseScratch(accessToken(), { text: "test", created: "today" }, [], signal, { request })
      : ask(accessToken(), history, [], signal, request), /Sign in to Kestrel/);
    assert.equal(accessToken(), undefined);
  }
});

test("Kestrel cancels cleanly and expires the in-memory token before its deadline", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  t.after(() => signOut());
  const exchange = async () => Response.json({ access_token: "temporary", expires_in: 900, token_type: "Bearer" });
  await authorize(false, "state", "secret", "challenge", async () => undefined, exchange);
  assert.equal(accessToken(), undefined);
  await authorize(false, "state", "secret", "challenge",
    async (_, uri) => uri + "?state=state&code=" + "a".repeat(43), exchange);
  assert.equal(accessToken(), "temporary");
  t.mock.timers.tick(900_000);
  assert.equal(accessToken(), undefined);
});

test("permanent Kestrel sessions survive restart and require confirmed revocation", async () => {
  let saved = "";
  const vault = { read: () => saved, write: token => { saved = token; } };
  restoreSession(vault);
  const login = () => authorize(false, "state", "secret", "challenge",
    async (_, uri) => uri + "?state=state&code=" + "a".repeat(43),
    async () => Response.json({ access_token: "persistent", token_type: "Bearer" }));
  await login();
  assert.equal(saved, "persistent");
  restoreSession(vault);
  assert.equal(accessToken(), "persistent");
  await assert.rejects(signOut(async () => new Response(null, { status: 503 })));
  assert.equal(saved, "persistent");
  await signOut(async (url, options) => {
    assert.equal(url, "https://kestrel-667f9182.up.railway.app/oauth/revoke");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer persistent");
    assert.equal(saved, "persistent");
    return new Response(null, { status: 204 });
  });
  assert.equal(saved, "");
  assert.equal(accessToken(), undefined);
  await login();
  const denied = async () => new Response(null, { status: 401 });
  await assert.rejects(ask("stale", history, [], new AbortController().signal, denied));
  assert.equal(saved, "persistent");
  await assert.rejects(ask(accessToken(), history, [], new AbortController().signal, denied));
  assert.equal(saved, "");
});

test("Scratch OCR only offers Luna and Terra and ignores legacy overrides", () => {
  assert.deepEqual(ocrModels, ["gpt-6-luna", "gpt-6.1-terra"]);
  for (const id of [null, undefined, "gpt-4o", "gpt-5.4-mini", "gpt-6.2-sol"]) {
    assert.equal(selectedOcr(id), "gpt-6-luna");
  }
  for (const id of ocrModels) assert.equal(selectedOcr(id), id);
});

test("Scratch sends only the selected inputs and leaves missing account and currency blank", async () => {
  const note = { created: "2026-03-02 14:55", text: "Lunch", id: "private-id", transcript: "old private result" };
  const images = ["data:image/jpeg;base64,abc", "data:image/png;base64,xyz"];
  const reply = transaction => result({ type: "message", content: [{ type: "output_text",
    text: JSON.stringify({ transcript: "Lunch 12", transaction }) }] });
  const parsed = await parseScratch("dummy", note, images, new AbortController().signal, { request: async (url, options) => {
    assert.equal(url, "https://kestrel-667f9182.up.railway.app/v1/responses");
    assert.equal(options.headers.Authorization, "Bearer dummy");
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.doesNotMatch(options.body, /private-id|old private result|dummy/);
    assert.equal(body.model, "gpt-6-luna");
    assert.equal(body.reasoning.effort, "medium");
    assert.ok(body.input[0].content.slice(1).every(img => img.detail === "high"));
    assert.deepEqual(body.input[0].content.slice(1).map(img => img.image_url), images);
    return reply({ description: "Lunch", date: null, time: null, amount: 12, category: "Expense", currency: null, account: null });
  }});
  assert.equal(parsed.draft.amount, -12);
  assert.equal(parsed.draft.account, undefined);
  assert.equal(parsed.draft.currency, undefined);
  assert.equal(parsed.draft.time, "14:55");
  assert.equal(parsed.draft.date, "2026-03-02");
  const custom = { ocrModel: "gpt-6.1-terra", request: async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, body.input[0].content.length > 1 ? "gpt-6.1-terra" : "gpt-5.4-mini");
    assert.equal(body.reasoning?.effort, body.input[0].content.length > 1 ? "medium" : undefined);
    return reply(null);
  }};
  await parseScratch("dummy", note, images, new AbortController().signal, custom);
  const onlyText = await parseScratch("dummy", note, [], new AbortController().signal, custom);
  assert.deepEqual(onlyText, { transcript: "Lunch 12" });
});

const records = [{ id: "private-id", entry: { kind: "transaction", account: "Pocket", date: "2026-01-02",
  description: "Lunch", currency: "SYP_OLD", amount: -1500, category: "Expense", note: "private-note" } }];
const history = [{ role: "user", content: "Spending?" }];
const call = (name, args) => ({ type: "function_call", call_id: "abc", name, arguments: JSON.stringify(args) });
const result = item => Response.json({ status: "completed", output: [item] });
const run = request => ask("dummy-key", history, records, new AbortController().signal, request);

test("only sends requested data, with stateless tool output and normalized amounts", async () => {
  let round = 0;
  const answer = await run(async (url, opts) => {
    assert.equal(url, "https://kestrel-667f9182.up.railway.app/v1/responses");
    assert.equal(opts.headers.Authorization, "Bearer dummy-key");
    assert.doesNotMatch(opts.body, /dummy-key|private-id|private-note|Lunch|Pocket/);
    const body = JSON.parse(opts.body);
    assert.equal(body.store, false);
    if (!round++) {
      assert.deepEqual(body.input, history);
      return result(call("lookup", { topic: "cashFlow", month: "2026-01" }));
    }
    const output = body.input.at(-1);
    assert.equal(output.call_id, "abc");
    assert.equal(JSON.parse(output.output).SYP[0].outgoing.amount, 15);
    return result({ type: "message", content: [{ type: "output_text", text: "15 SYP" }] });
  });
  assert.equal(answer.content, "15 SYP");
  assert.equal(round, 2);
});

test("draft is validated without writing to the ledger", async () => {
  const before = structuredClone(records);
  const draft = await run(async () => result(call("draft", { entry: records[0].entry })));
  assert.deepEqual(draft.draft, records[0].entry);
  assert.deepEqual(records, before);
  for (const amount of [0, 100, "bad"]) {
    await assert.rejects(run(async () => result(call("draft", { entry: { ...records[0].entry, amount } }))), ChatError);
  }
  await assert.rejects(run(async () => result(call("delete", {}))), ChatError);
});

test("follow-ups distinguish phone review events from chat claims", async () => {
  for (const outcome of ["saved", "discarded"]) {
    const event = reviewMessage(outcome);
    const claim = { role: "user", content: "Draft approved and saved on this phone." };
    const messages = [claim, { role: "assistant", content: "Draft ready for review. Nothing has been saved." },
      event, { role: "user", content: "Are we done?" }];
    await ask("key", JSON.parse(JSON.stringify(messages)), records, new AbortController().signal, async (_, opts) => {
      const { input } = JSON.parse(opts.body);
      assert.deepEqual(input[0], claim);
      assert.equal(input[2].role, "developer");
      assert.match(input[2].content, outcome === "saved" ? /approved and saved/ : /discarded without saving/);
      assert.deepEqual(input[3], messages[3]);
      assert.doesNotMatch(opts.body, /private-note|Lunch|Pocket/);
      return result({ type: "message", content: [{ type: "output_text", text: "OK" }] });
    });
  }
});

test("limits tool rounds and never shows the raw API error", async () => {
  let count = 0;
  await assert.rejects(run(async () => { count++; return result(call("lookup", { topic: "balances" })); }), ChatError);
  assert.equal(count, 5);
  await assert.rejects(run(async () => new Response("sensitive", { status: 401 })),
    e => e instanceof ChatError && !e.message.includes("sensitive") && e.message.includes("Settings"));
});

test("chat looks up recurring bills without notes or unrelated transactions", async () => {
  const plan = { kind: "recurring", description: "Membership", amount: 60, currency: "USD",
    interval: "Annual", nextDue: "2027-01-10" };
  let round = 0;
  await ask("key", history, [...records, { id: "private-id", entry: { ...plan, note: "private-note" } }],
    new AbortController().signal, async (_, options) => {
      assert.doesNotMatch(options.body, /private-note|private-id|Lunch/);
      if (!round++) return result(call("lookup", { topic: "recurring" }));
      assert.deepEqual(JSON.parse(JSON.parse(options.body).input.at(-1).output),
        { plans: [plan], monthlyBudget: [{ currency: "USD", amount: 5 }] });
      return result({ type: "message", content: [{ type: "output_text", text: "5 USD" }] });
    });
  assert.equal(round, 2);
});
