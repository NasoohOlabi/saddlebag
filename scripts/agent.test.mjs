import { localDrafts, quickExpense, restoreChat } from "../src/chat-drafts.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { ask, ChatError, chatPreferences, reviewMessage } from "../src/agent.ts";
import { ocrModels, selectedOcr, parseScratch } from "../src/scratch-ai.ts";
import { accessToken, authorize, postResponses, restoreSession, signOut } from "../src/kestrel.ts";

function readUpload({ method, headers, body }) {
  assert.equal(method, "POST");
  assert.equal(headers.Prefer, "return=minimal");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["Content-Encoding"], "gzip");
  assert.equal(new Headers(headers).has("Accept-Encoding"), false);
  assert.ok(body instanceof ArrayBuffer);
  const json = new TextDecoder("utf-8", { fatal: true }).decode(gunzipSync(body));
  return { json, body: JSON.parse(json) };
}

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
    const { json, body } = readUpload(options);
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.doesNotMatch(json, /private-id|old private result|dummy/);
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
    const { body } = readUpload(options);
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

test("Kestrel keeps tiny JSON plain and requests a minimal reply", async () => {
  const signal = new AbortController().signal;
  const request = async (_, options) => {
    assert.equal(options.method, "POST");
    assert.equal(options.signal, signal);
    assert.deepEqual(options.headers, {
      Authorization: "Bearer token", "Content-Type": "application/json", Prefer: "return=minimal",
    });
    assert.equal(options.body, '{"input":"مرحبا"}');
    return new Response(null, { status: 204 });
  };
  await postResponses({ token: "token", signal, request }, { input: "مرحبا" });
});

test("a failed compressed request never replays the model call", async () => {
  let attempts = 0;
  const request = async (_, options) => {
    readUpload(options);
    attempts++;
    return new Response(null, { status: 415 });
  };
  await assert.rejects(run(request), /415/);
  assert.equal(attempts, 1);
  await assert.rejects(parseScratch("token", { text: "Lunch", created: "2026-12-01" }, [],
    new AbortController().signal, { request }), /415/);
  assert.equal(attempts, 2);
});

test("chat, lookup, Scratch and photo upload budgets with compact and legacy replies", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 1, 12) });
  const signal = new AbortController().signal;
  function measure(options, name, maxBytes, minSavings) {
    assert.equal(options.signal, signal);
    assert.equal(options.headers.Authorization, "Bearer test");
    const { json, body } = readUpload(options);
    const before = Buffer.byteLength(json);
    const after = options.body.byteLength;
    const saved = 100 * (1 - after / before);
    t.diagnostic(`${name} body: ${before} -> ${after} bytes (${saved.toFixed(1)}% saved)`);
    assert.ok(after <= maxBytes && saved >= minSavings, name + " exceeded its upload budget");
    return body;
  }
  const legacy = text => Response.json({
    id: "resp_test", object: "response", status: "completed", model: "gpt-5.4-mini", usage: { total_tokens: 300 },
    output: [{ id: "msg_test", type: "message", role: "assistant", status: "completed",
      content: [{ type: "output_text", text, annotations: [] }] }],
  });

  const history = [
    { role: "user", content: "Did I spend more on groceries or transport?" },
    { role: "assistant", content: "Which month should I check?" },
    { role: "user", content: "كل مصاريف شهر نوفمبر لو سمحت 🧾" },
  ];
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: String(i), entry: { kind: "transaction", account: "Cash SYP", currency: "SYP", category: "Expense",
      date: "2026-11-" + String(i + 1).padStart(2, "0"), amount: -((i * 73) % 500 + 50),
      description: ["Vegetables", "سيارة أجرة", "Bread and milk", "Bus fare", "Fruit"][i % 5] },
  }));
  let rounds = 0;
  const answer = await ask("test", history, rows, signal, async (_, options) => {
    if (!rounds++) {
      // Removing repeated date regexes shrinks both the raw body and the
      // percentage saved by gzip. Bound the actual transfer more tightly.
      assert.deepEqual(measure(options, "Chat", 2300, 78).input.slice(1), history);
      return result(call("lookup", { topic: "transactions", month: "2026-11" }));
    }
    const output = measure(options, "Lookup follow-up", 2800, 80).input.at(-1);
    assert.equal(output.type, "function_call_output");
    assert.equal(output.call_id, "abc");
    assert.deepEqual(JSON.parse(output.output).latest, rows.map(row => row.entry).reverse());
    return legacy("OK");
  });
  assert.equal(rounds, 2);
  assert.equal(answer.content, "OK");

  const note = { created: "2026-12-01 11:35", text: "خضار ١٥٠ ليرة 🥕\nBread 25 SYP" };
  // High entropy approximates a compressed camera image before base64 encoding.
  const photo = Buffer.alloc(375 * 1024);
  let seed = 42;
  for (let i = 0; i < photo.length; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    photo.writeUInt32LE(seed >>> 0, i);
  }
  const image = "data:image/jpeg;base64," + photo.toString("base64");
  for (const images of [[], [image]]) {
    const request = async (_, options) => {
      const body = images.length ? measure(options, "Photo OCR", 405000, 22) : measure(options, "Scratch text", 875, 40);
      const [text, ...photos] = body.input[0].content;
      assert.deepEqual(JSON.parse(text.text), { captured: note.created, text: note.text });
      assert.deepEqual(photos, images.map(image_url => ({ type: "input_image", image_url, detail: "high" })));
      const reply = JSON.stringify({ transcript: note.text, transaction: null });
      return images.length ? result({ type: "message", content: [{ type: "output_text", text: reply }] }) : legacy(reply);
    };
    assert.deepEqual(await parseScratch("test", note, images, signal, { request }), { transcript: note.text });
  }
});

test("recall stays conversational with pending drafts and speculative amounts", async () => {
  const user = content => ({ role: "user", content });
  const pending = [{ id: "coffee", entry: quickExpense("20 coffee") }];
  const messages = [user("20 coffee"), user("What might I have forgotten or missed yesterday?")];
  assert.equal(localDrafts(messages, [], pending), undefined);
  for (const idea of ["50 maybe lunch", "100 taxi I think", "٣٠ يمكن خبز", "Maybe these?\n50 lunch"]) {
    assert.equal(localDrafts([user(idea)], [], pending), undefined);
    assert.equal(localDrafts([user(idea), user("recover")], [], pending), undefined);
  }
  const reply = await ask("key", messages, [], new AbortController().signal, async (_, opts) => {
    const { body: { input } } = readUpload(opts);
    assert.match(input[0].content, /Pending drafts, not saved.*coffee/);
    assert.equal(input[1].role, "developer");
    assert.match(input[1].content, /Always be concise.*Markdown.*bold.*open-ended questions.*Never press for draft review.*never guesses/);
    assert.deepEqual(input.slice(2), messages);
    return result({ type: "message", content: [{ type: "output_text", text: "Where did you go after coffee?" }] });
  }, undefined, pending);
  assert.deepEqual(reply, { content: "Where did you go after coffee?" });
  assert.deepEqual(restoreChat(JSON.stringify({ messages, drafts: pending }), []).drafts, pending);
});

test("recover shorthand after repeated clarifications, without duplicating posted or pending groceries", () => {
  const messages = ["435 meat", "160 cheeses", "105 vegetables", "Yes log the trashs and let me know"]
    .flatMap(content => [{ role: "user", content }, { role: "assistant", content: "Date and currency?" }]);
  const legacy = restoreChat(JSON.stringify(messages), []);
  const fix = [...legacy.messages, { role: "user", content: "You fucked up before; you should fix it." }];
  const batch = localDrafts(fix, [], []);
  assert.deepEqual(batch.entries.map(e => e.amount), [-435, -160, -105]);
  assert.ok(batch.entries.every(e => e.account === "Cash SYP" && e.category === "Expense" && e.currency === "SYP"));
  const rows = batch.entries.map((entry, i) => ({ id: String(i), entry: { ...entry, date: "2026-12-21" } }));
  const partial = localDrafts(fix, rows.slice(0, 2), []);
  assert.deepEqual(partial.entries.map(e => e.description), ["vegetables"]);
  assert.equal(localDrafts(fix, rows, []).entries.length, 0);
  const stored = JSON.stringify({ messages, drafts: rows });
  assert.deepEqual(restoreChat(stored, []).drafts, rows);
  assert.deepEqual(restoreChat(stored, rows).drafts, []);
  assert.equal(localDrafts(fix, [], batch.entries.map((entry, i) => ({ id: String(i), entry }))).entries.length, 0);
  assert.equal(quickExpense("$100 meat").currency, "USD");
  assert.equal(quickExpense("100 dollars for vegetables").account, "Cash USD");
  assert.equal(quickExpense("200 USD to SYP"), undefined);
  assert.equal(quickExpense("435 meat yesterday"), undefined);
  assert.equal(localDrafts([{ role: "user", content: "435 meat\n160 cheeses\n105 vegetables" }], [], []).entries.length, 3);
});

test("model can prepare both signed exchange legs for review", async () => {
  const entries = [-200, 28600].map((amount, i) => ({ ...records[0].entry, amount, category: "Transfer",
    account: i ? "Cash SYP" : "Cash USD", currency: i ? "SYP" : "USD" }));
  const reply = await run(async () => result(call("draft_batch", { entries })));
  assert.deepEqual(reply.entries, entries);
  await assert.rejects(run(async () => result(call("draft_batch", { entries: [...entries, {}] }))), ChatError);
});

test("chat preferences and new SYP instructions apply across tool rounds", async () => {
  assert.deepEqual(chatPreferences("unknown", "bad", true), { model: "gpt-5.4-mini", effort: "medium", fast: false });
  const preferences = chatPreferences("gpt-6.1-terra", "high");
  let rounds = 0;
  await ask("key", [{ role: "user", content: "Log 100 for vegetables" }], records,
    new AbortController().signal, async (_, opts) => {
      const { body } = readUpload(opts);
      assert.equal(body.model, "gpt-6.1-terra");
      assert.deepEqual(body.reasoning, { effort: "high" });
      assert.equal("service_tier" in body, false);
      assert.equal(body.max_output_tokens, 4096);
      assert.match(body.instructions, /Default unmarked amounts to new Syrian pounds/);
      assert.match(body.instructions, /USD only for explicit dollars/);
      if (!rounds++) return result(call("lookup", { topic: "balances" }));
      return result({ type: "message", content: [{ type: "output_text", text: "OK" }] });
    }, preferences);
  assert.equal(rounds, 2);
});

test("only sends requested data, with stateless tool output and normalized amounts", async () => {
  let round = 0;
  const answer = await run(async (url, opts) => {
    assert.equal(url, "https://kestrel-667f9182.up.railway.app/v1/responses");
    assert.equal(opts.headers.Authorization, "Bearer dummy-key");
    const { json, body } = readUpload(opts);
    assert.doesNotMatch(json, /dummy-key|private-id|private-note|Lunch|Pocket/);
    assert.equal(body.store, false);
    if (!round++) {
      assert.deepEqual(body.input.slice(1), history);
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
      const { json, body: { input: [, ...input] } } = readUpload(opts);
      assert.deepEqual(input[0], claim);
      assert.equal(input[2].role, "developer");
      assert.match(input[2].content, outcome === "saved" ? /approved and saved/ : /discarded without saving/);
      assert.deepEqual(input[3], messages[3]);
      assert.doesNotMatch(json, /private-note|Lunch|Pocket/);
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
      const { json, body } = readUpload(options);
      assert.doesNotMatch(json, /private-note|private-id|Lunch/);
      if (!round++) return result(call("lookup", { topic: "recurring" }));
      const output = JSON.parse(body.input.at(-1).output);
      assert.deepEqual(output.plans, [plan]);
      assert.deepEqual(output.monthlyBudget, [{ currency: "USD", amount: 5 }]);
      assert.deepEqual(output.annualBudget, [{ currency: "USD", amount: 60, estimated: false }]);
      return result({ type: "message", content: [{ type: "output_text", text: "5 USD" }] });
    });
  assert.equal(round, 2);
});

test("photo plus voice uses the receipt context, never local media paths or shorthand alone", async () => {
  const message = { role: "user", content: "30 repairs", receipt: "Repair ticket $50",
    photo: "chat-abc.jpg", audio: ["chat-def.wav", "chat-fed.wav"] };
  assert.equal(localDrafts([message], [], []), undefined);
  assert.equal(localDrafts([message, { role: "user", content: "recover" }], [], []), undefined);
  for (const content of ["", "30 repairs", "دفعت ثلاثين دولار"]) {
    const { messages } = restoreChat(JSON.stringify([{ ...message, content }]), []);
    await ask("key", messages, [], new AbortController().signal, async (_, opts) => {
      const { json, body } = readUpload(opts);
      assert.deepEqual(JSON.parse(body.input.at(-1).content), { message: content, photoTranscript: message.receipt });
      assert.doesNotMatch(json, /chat-abc|chat-def|chat-fed/);
      return result({ type: "message", content: [{ type: "output_text", text: "OK" }] });
    });
  }
});

test("receipt chat uses the same JSON Schema for batch and single drafts", async () => {
  await assert.rejects(ask("token", [{ role: "user", content: "Read this", receipt: "item 250" }],
    [], new AbortController().signal, async (_, init) => {
      const { body: { tools } } = readUpload(init);
      const properties = name => tools.find(tool => tool.name === name).parameters.properties;
      const items = properties("draft_batch").entries.items;
      assert.deepEqual(items, properties("draft").entry);
      assert.equal(items.anyOf.find(s => s.properties.kind.const === "recurring").properties.amount.exclusiveMinimum, 0);
      return new Response(null, { status: 400 });
    }), /rejected \(400\)/);
});

import { reconcile } from "../src/reconcile.ts";
import { begin, startsReview } from "../src/recall.ts";

test("current holdings start review and the original date survives payment approval and reopening", () => {
  assert.ok(startsReview("I currently have 300 USD and 10000 SYP"));
  assert.ok(startsReview("معي ٣٠٠ دولار"));
  assert.equal(startsReview("I have 3 receipts"), false);
  assert.equal(quickExpense("300 USD cash"), undefined);
  const records = [{ id: "opening", entry: { ...quickExpense("$100 cashbox", "2026-12-27"), amount: 100, category: "Income" } }];
  const count = { id: "count", entry: { kind: "balance", date: "2027-01-02", account: "Cash USD", amount: 60, currency: "USD" } };
  const payment = { id: "payment", entry: quickExpense("$15 lunch", "2026-12-30") };
  const session = begin(records, count.entry.date);
  const restored = restoreChat(JSON.stringify({ messages: [], session }), records);
  assert.deepEqual(restored.session, session);
  assert.equal(restored.session.last, "2026-12-27");
  const report = (saved, drafts) => reconcile(saved, drafts, "2027-01-03", restored.session.since).rows[0];
  assert.equal(report(records, [count, payment]).gap, 25);
  assert.equal(report(records, [count, payment]).pending, -15);
  assert.equal(report(records, [count]).gap, 40);
  assert.equal(report([...records, count, payment], []).gap, 25);
});

test("reconciliation sends live gap data and forbids invented adjustments", async () => {
  const opening = { ...quickExpense("$100 sale", "2025-01-01"), category: "Income", amount: 100 };
  const records = [{ id: "a", entry: opening }];
  const drafts = [{ id: "b", entry: { kind: "balance", date: "2025-01-02", account: "Cash USD", currency: "USD", amount: 50 } }];
  await assert.rejects(ask("key", [{ role: "user", content: "Maybe groceries?" }], records, new AbortController().signal,
    async (_, opts) => {
      const { body: { input } } = readUpload(opts);
      assert.match(input[1].content, /Reconciliation mode.*2025-01-01.*what-ifs.*"gap":50/);
      return result({ type: "function_call", name: "draft", call_id: "a", arguments: JSON.stringify({ entry: { ...opening, category: "Adjustment" } }) });
    }, undefined, drafts, undefined, begin(records, "2025-01-02")), /No adjustment/);
});
