import test from "node:test";
import assert from "node:assert/strict";
import { ask, ChatError } from "../src/agent.ts";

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

test("limits tool rounds and never shows the raw API error", async () => {
  let count = 0;
  await assert.rejects(run(async () => { count++; return result(call("lookup", { topic: "balances" })); }), ChatError);
  assert.equal(count, 5);
  await assert.rejects(run(async () => new Response("sensitive", { status: 401 })),
    e => e instanceof ChatError && !e.message.includes("sensitive") && e.message.includes("Settings"));
});
