import test from "node:test";
import assert from "node:assert/strict";
import { ask, ChatError, reviewMessage } from "../src/agent.ts";
import { chooseOcr, rateOcr, availableOcr, parseScratch } from "../src/scratch-ai.ts";

test("OCR discovers available vision families without sending note data", async () => {
  const signal = new AbortController().signal;
  const models = await availableOcr("dummy", signal, async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/models");
    assert.deepEqual(options, { signal, headers: { Authorization: "Bearer dummy" } });
    return Response.json({ data: [
      ...["gpt-5.4-mini", "gpt-5.4-mini-2026-03-17", "gpt-5.9", "gpt-4.1-nano",
        "gpt-4o-2024-05-13", "gpt-4o-mini-transcribe", "gpt-image-1", "o3-mini",
        "gpt-4o-mini-2024-07-18", "o3", "o3", "gpt-5-search-api"].map(id => ({ id })),
      { id: "gpt-5", shutdown_date: "2020-01-01" },
    ] });
  });
  assert.equal(chooseOcr({ recent: [], generation: 0 }, models), "gpt-5.4-mini");
  assert.ok(!models.includes("gpt-5"));
  assert.throws(() => chooseOcr({}, ["gpt-4o", "gpt-5.3", "o3", "gpt-5"]), ChatError);
  await assert.rejects(availableOcr("dummy", signal, async () => new Response(null, { status: 403 })),
    /model list permissions/);
});

test("OCR escalates on repeated poor ratings and cautiously retries a cheaper tier", () => {
  const ids = ["gpt-5.4", "gpt-5.4-mini", "gpt-4.1", "gpt-6-luna"];
  let state = { recent: [], generation: 0 };
  const next = () => chooseOcr(state, ids);
  const rate = good => {
    state = rateOcr(state, { model: next(), generation: state.generation }, good);
  };
  assert.equal(next(), "gpt-6-luna");
  rate(false);
  rate(true);
  assert.equal(next(), "gpt-6-luna");
  rate(false);
  assert.equal(next(), "gpt-5.4-mini");
  for (let i = 0; i < 5; i++) rate(true);
  assert.equal(next(), "gpt-6-luna");
  rate(false);
  assert.equal(next(), "gpt-5.4-mini");
  assert.equal(rateOcr(state, { generation: 0, model: "gpt-6-luna" }, false), state);
  assert.equal(rateOcr(state, { generation: state.generation, rating: false }, false), state);
  rate(false);
  rate(false);
  assert.equal(next(), "gpt-5.4");
  rate(false);
  rate(false);
  assert.equal(next(), "gpt-5.4");
  assert.equal(chooseOcr({}, ["gpt-5.4-mini", "gpt-5.4-nano"]), "gpt-5.4-nano");
});

test("Scratch sends only the selected inputs and leaves missing account and currency blank", async () => {
  const note = { created: "2026-03-02 14:55", text: "Lunch", id: "private-id", transcript: "old private result" };
  const images = ["data:image/jpeg;base64,abc", "data:image/png;base64,xyz"];
  const reply = transaction => result({ type: "message", content: [{ type: "output_text",
    text: JSON.stringify({ transcript: "Lunch 12", transaction }) }] });
  const parsed = await parseScratch("dummy", note, images, new AbortController().signal, { request: async (_, options) => {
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
  const custom = { ocrModel: "gpt-5.4", request: async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, body.input[0].content.length > 1 ? "gpt-5.4" : "gpt-5.4-mini");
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
    assert.equal(url, "https://api.openai.com/v1/responses");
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
