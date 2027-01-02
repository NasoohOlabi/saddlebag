import assert from "node:assert/strict";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { ask, chatPreferences, reviewMessage } from "../src/agent.ts";
import { quickExpense, localDrafts, preferencesForSend, restoreChat } from "../src/chat-drafts.ts";
import { connectedRequest } from "../src/connection.ts";
import { parseScratch } from "../src/scratch-ai.ts";

const user = content => ({ role: "user", content, date: "2027-01-03" });
const answer = content => ({ role: "assistant", content });
const signal = () => new AbortController().signal;
const result = (...output) => Response.json({ status: "completed", output });
const reply = text => result({ type: "message", content: [{ type: "output_text", text }] });
const call = (name, args) => ({ type: "function_call", name, arguments: JSON.stringify(args), call_id: "call_1" });
const decode = options => JSON.parse(gunzipSync(options.body));
const transaction = { kind: "transaction", account: "Pocket", date: "2027-01-03", amount: -1500, currency: "SYP_OLD",
  category: "Expense", description: "PRIVATE_PRODUCT", note: "PRIVATE_NOTE" };
const records = [
  transaction,
  { ...transaction, account: "Bank", amount: -21.52, currency: "USD", amountEstimated: true },
  { ...transaction, amount: -77777, category: "Transfer" },
  { ...transaction, amount: 90000, category: "Income" },
  { ...transaction, date: "2026-12-31", amount: -793, currency: "SYP" },
  { kind: "balance", date: "2027-01-01", amount: 23, currency: "SYP_OLD", account: "Pocket", note: "PRIVATE_COUNT" },
  { kind: "gold", description: "Ring", karat: "21K", grams: 5, costUsd: 230, approximate: true },
  { kind: "gold", description: "Chain", karat: "24K", grams: 10, costUsd: null, approximate: false },
  { kind: "quote", karat: "21K", date: "2026-08-03", usdPerGram: 55 },
].map((entry, i) => ({ entry, id: "PRIVATE_ID" + i }));
const local = prompt => localDrafts([user(prompt)], records, []);

test("Assistant sends internal line breaks and blank lines unchanged", async () => {
  const prompt = "Compare these expenses:\nCoffee 3\n\nLunch 12";
  await ask("key", [user(prompt)], records, signal(), async (_, options) => {
    assert.equal(decode(options).input.at(-1).content, prompt);
    return reply("OK");
  });
});

test("offline totals use saved cash flow, original denominations, estimates and the right calendar month", () => {
  for (const prompt of ["How much did I spend this month?", "كم صرفت هذا الشهر؟", "قديش صرفت هالشهر"]) {
    const { content, entries, local: offline } = local(prompt);
    assert.deepEqual(entries, []);
    assert.equal(offline, true);
    assert.match(content, /2027-01/);
    assert.match(content, /15\.00 SYP/);
    assert.match(content, /≈ \$21\.52/);
    assert.doesNotMatch(content, /793|777|900|PRIVATE|Pocket|23\.00/);
  }
  assert.match(local("كم صرفت الشهر الماضي؟").content, /2026-12\n\*\*793\.00 SYP\*\*/);
  assert.match(localDrafts([user("Spending this month")], [], records).content, /No recorded expenses/);
  for (const prompt of ["Show my account balances", "أرصدة حساباتي"]) {
    const { content } = local(prompt);
    assert.match(content, /Pocket · 23\.00 old SYP · 2027-01-01/);
    assert.match(content, /Bank · ≈ \*\*−\$21\.52\*\*/);
    assert.match(content, /Pocket · \*\*-685\.77 SYP\*\*/);
    assert.doesNotMatch(content, /PRIVATE/);
  }
  const gold = local("Compare my gold value with its cost").content;
  assert.match(gold, /Ring · 21K[\s\S]+2026-08-03 · \$275\.00[\s\S]+≈ \$230\.00[\s\S]+\$45\.00/);
  assert.match(gold, /Chain[\s\S]+No saved quote.\nCost unknown/);
  assert.match(local("كم قيمة ذهبي؟").content, /القيمة التقديرية/);
});

test("qualified questions, attached receipts and ambiguous amounts stay out of local shortcuts", () => {
  for (const text of ["How much did I spend this month on trips?", "كم صرفت هذا الشهر على الأكل؟",
    "Show my account balances and draft lunch", "What did I spend in January?"]) assert.equal(local(text), undefined);
  for (const extra of [{ photo: "chat-b.jpg" }, { receipt: "unclear" }])
    assert.equal(localDrafts([{ ...user("Show my account balances"), ...extra }], records, []), undefined);
  for (const text of ["٢٥ دولار إلى ليرة", "١٥٠ دولار من علي", "١٢٠ ليرة قديمة خبز", "١٠ أمس خبز", "١٢ راتب",
    "١٫٢٣٤ خبز", "١٢٠ دولار", "٢٠ يورو خبز", "100 USD bread SYP", "$20 SYP bread", "0 حليب",
    "١٢٠ ليرة سورية", "٢٠ دولار أمريكي", "٢٥ ربح", "١٠٠ سحب", "١٢،٥ خبز"]) {
    assert.equal(quickExpense(text), undefined, text);
  }
});

test("Arabic numerals and decimal separators produce reviewable cash drafts without a write", () => {
  const snapshot = structuredClone(records);
  const event = user("١٢٠ ليرة سورية خبز، ٢٥٫٦٥ دولار أمريكي أكل\n۳۵ خضار");
  const { entries, content } = localDrafts([event], records, []);
  assert.match(content, /مسودات مصاريف: 3/);
  assert.deepEqual(entries.map(({ description, amount, account, currency, date }) =>
    [description, amount, account, currency, date]), [
    ["خبز", -120, "Cash SYP", "SYP", "2027-01-03"],
    ["أكل", -25.65, "Cash USD", "USD", "2027-01-03"],
    ["خضار", -35, "Cash SYP", "SYP", "2027-01-03"],
  ]);
  assert.deepEqual(localDrafts([event], records, entries.map((entry, i) => ({ entry, id: String(i) }))).entries, []);
  assert.deepEqual(records, snapshot);
});

test("a local result stays on the phone and short explanations have only the read tool", async () => {
  const previous = { ...answer("Pocket · 23.00 old SYP"), local: true };
  for (const prompt of ["Why is that?", "ليش هيك؟", "ماذا يعني ذلك؟"]) {
    const messages = [user("Show my account balances"), previous, user(prompt)];
    let requests = 0;
    const run = request => ask("dummy", messages, records, signal(), request, chatPreferences("gpt-6.1-terra", "high"));
    const response = await run(async (_, options) => {
      requests++;
      const body = decode(options);
      assert.equal(body.model, "gpt-6.1-terra");
      assert.deepEqual(body.reasoning, { effort: "high" });
      assert.equal(body.store, false);
      assert.deepEqual(body.tools.map(t => t.name), ["lookup"]);
      assert.doesNotMatch(JSON.stringify(body), /Pocket|23\.00|PRIVATE/);
      assert.ok(options.body.byteLength <= 1100);
      assert.equal(body.input.at(-1).content, prompt);
      return reply("شرح");
    });
    assert.equal(response.content, "شرح");
    assert.equal(requests, 1);
    await assert.rejects(run(async () => result(call("draft", { entry: transaction }))), /Unsupported/);
  }
  for (const last of [user("Why is that? Draft a refund."), { ...user("Why?"), receipt: "Receipt" }]) {
    await ask("key", [previous, last], records, signal(), async (_, options) => {
      assert.deepEqual(decode(options).tools.map(t => t.name).sort(), ["draft", "draft_batch", "lookup"]);
      return reply("OK");
    });
  }
});

test("Fast mode is opt-in for each chat model and applies across reads without changing reasoning", async () => {
  for (const id of ["gpt-5.4-mini", "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"]) {
    for (const fast of [false, true]) {
      const settings = chatPreferences(id, "high", fast);
      let rounds = 0;
      const response = await ask("key", [user("Check my latest purchases")], records, signal(), async (_, options) => {
        const body = decode(options);
        assert.equal(body.model, id);
        assert.deepEqual(body.reasoning, { effort: "high" });
        assert.equal(body.store, false);
        assert.equal("service_tier" in body, fast);
        if (fast) assert.equal(body.service_tier, "fast");
        if (++rounds === 1) return result(call("lookup", { topic: "transactions" }));
        return reply("Done");
      }, settings);
      assert.equal(rounds, 2);
      assert.equal(response.content, "Done");
    }
  }
});

test("an interrupted turn keeps its original model, effort and price across restart", () => {
  const normal = chatPreferences("gpt-6-luna", "low");
  const fast = chatPreferences("gpt-6.1-terra", "high", true);
  const next = { ...user("Review"), photo: "chat-abc.jpg" };
  const restore = preferences => restoreChat(JSON.stringify({
    messages: [], drafts: [], outgoing: { ...next, receipt: "USD 12", preferences },
  }), []).outgoing;
  for (const [first, current] of [[normal, fast], [fast, normal]]) {
    assert.deepEqual(preferencesForSend(next, restore(first), current), first);
    assert.deepEqual(preferencesForSend({ ...next, content: "Edited" }, restore(first), current), current);
    assert.deepEqual(preferencesForSend({ ...next, photo: "chat-def.jpg" }, restore(first), current), current);
    assert.deepEqual(preferencesForSend(next, undefined, current), current);
  }
  assert.equal(preferencesForSend(next, restore(undefined), fast).fast, false);
  assert.deepEqual(preferencesForSend(next, restore(null), fast), fast);
  assert.throws(() => restore({ ...fast, fast: "yes" }));
});

test("a dropped lookup response resumes at the failed round and only returns an unapproved draft", async () => {
  const retry = { calls: [] };
  const before = structuredClone(records);
  const messages = [user("Check my spending and prepare a draft.")];
  const options = chatPreferences("gpt-6-luna", "low", true);
  const run = request => ask("dummy", messages, records, signal(), request, options, [], retry);
  let attempts = 0, second;
  await assert.rejects(run(async (_, init) => {
    if (++attempts === 1) return result(call("lookup", { topic: "cashFlow", month: "2027-01" }));
    second = decode(init);
    throw new TypeError("disconnected");
  }), /disconnected/);
  assert.equal(attempts, 2);
  assert.equal(retry.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(retry), /PRIVATE|Pocket|SYP/);
  const draft = await run(async (_, init) => {
    attempts++;
    assert.deepEqual(decode(init), second);
    assert.deepEqual(second.reasoning, { effort: "low" });
    assert.equal(second.service_tier, "fast");
    assert.equal(second.model, "gpt-6-luna");
    assert.equal(JSON.parse(second.input.at(-1).output).SYP[0].outgoing.amount, 15);
    return result(call("draft", { entry: transaction }));
  });
  assert.equal(attempts, 3);
  assert.deepEqual(draft.entries, [transaction]);
  assert.deepEqual(records, before);
});

test("restore keeps interrupted media separate from chat and filters already saved draft IDs", () => {
  const outgoing = { ...user("I paid $20"), photo: "chat-abc.jpg", audio: ["chat-abc.wav"], receipt: "USD 29.00" };
  const raw = JSON.stringify({ messages: [reviewMessage("discarded")], outgoing, drafts: records.slice(0, 2) });
  const restored = restoreChat(raw, records.slice(0, 1));
  assert.deepEqual(restored.outgoing, outgoing);
  assert.equal(restored.messages.length, 1);
  assert.deepEqual(restored.drafts, records.slice(1, 2));
  assert.equal(restoreChat("[]", []).outgoing, undefined);
  assert.throws(() => restoreChat(JSON.stringify({ messages: [], outgoing: { ...outgoing, photo: "../escape" } }), []));
});

test("receipt chat requests just the transcript, keeping OCR choice and uncertain digits", async () => {
  const text = "إجمالي ٢٩، المدفوع ٢[?]";
  const value = await parseScratch("token", { text: "", created: "2027-01-02" }, ["data:image/jpeg;base64,abc"], signal(), {
    transcriptOnly: true, ocrModel: "gpt-6.1-terra", request: async (_, options) => {
      const body = decode(options);
      assert.equal(body.model, "gpt-6.1-terra");
      assert.deepEqual(body.reasoning, { effort: "medium" });
      assert.equal("service_tier" in body, false);
      assert.equal(body.input[0].content[1].detail, "high");
      assert.deepEqual(body.text.format.schema.required, ["transcript"]);
      assert.equal(body.text.format.schema.properties.transaction, undefined);
      assert.match(body.instructions, /\[\?\]/);
      return reply(JSON.stringify({ transcript: text }));
    },
  });
  assert.deepEqual(value, { transcript: text });
});

test("a rejected or interrupted upload suggests a smaller crop without resending the image", async () => {
  for (const [status, message] of [[400, /smaller crop/], [413, /smaller crop/], [403, /access/], [429, /limit/]]) {
    let attempts = 0;
    await assert.rejects(parseScratch("dummy", { text: "", created: "2027-01-03" }, ["data:image/jpeg;base64,abc"],
      signal(), { request: async () => { attempts++; return new Response(null, { status }); } }), message);
    assert.equal(attempts, 1);
  }
});

function radio(online = false) {
  const listeners = new Set();
  return {
    listeners,
    addNetworkStateListener(fn) { listeners.add(fn); return { remove() { listeners.delete(fn); } }; },
    getNetworkStateAsync: async () => ({ isConnected: online }),
    connect() { for (const listener of listeners) listener({ isConnected: true }); },
  };
}

test("offline sends wait without polling, reconnect once and never replay a lost response", async () => {
  const network = radio();
  const states = [];
  let requests = 0;
  const request = connectedRequest(network, signal(), state => states.push(state), async () => {
    requests++;
    throw new TypeError("disconnected after upload");
  });
  const work = request("test");
  await Promise.resolve();
  assert.equal(requests, 0);
  assert.deepEqual(states, [true]);
  network.connect();
  network.connect();
  await assert.rejects(work, /disconnected after upload/);
  assert.deepEqual(states, [true, false]);
  assert.equal(requests, 1);
  assert.equal(network.listeners.size, 0);
});

test("a stale network snapshot cannot override a newer disconnection", async () => {
  const network = radio();
  const snapshot = Promise.withResolvers();
  network.getNetworkStateAsync = () => snapshot.promise;
  let requests = 0;
  const request = connectedRequest(network, signal(), () => {}, async () => {
    requests++;
    return reply("OK");
  });
  const work = request("test");
  for (const listener of network.listeners) listener({ isConnected: false });
  snapshot.resolve({ isConnected: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 0);
  network.connect();
  await work;
  assert.equal(requests, 1);
});

test("Stop cancels a download even when the response headers have arrived", async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const request = connectedRequest(radio(true), controller.signal, () => {}, async (_, init) => ({
    ok: true, status: 200,
    json: () => new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("download stopped")));
      started.resolve();
    }),
  }));
  const pending = ask("dummy", [user("Read")], records, controller.signal, request);
  await started.promise;
  controller.abort();
  await assert.rejects(pending, /download stopped/);
});

test("ambiguous multi-action replies cannot create a partial batch", async () => {
  const first = call("draft", { entry: transaction });
  const second = { ...first, call_id: "call_2" };
  await assert.rejects(ask("dummy", [user("Exchange")], records, signal(), async () =>
    result(first, second)), /simultaneous actions/);
});

test("stop and the offline deadline release subscriptions without uploading", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stop of [true, false]) {
    const network = radio();
    const controller = new AbortController();
    const request = connectedRequest(network, controller.signal, () => {}, () => assert.fail("unexpected fetch"));
    const work = request("test");
    await Promise.resolve();
    if (stop) controller.abort();
    else t.mock.timers.tick(60_000);
    await assert.rejects(work, stop ? /Cancelled/ : /Offline/);
    assert.equal(network.listeners.size, 0);
    network.connect();
  }
});

test("a late response after Stop cannot produce a draft, tool result or transcription", async () => {
  for (const action of ["draft", "lookup", "scratch"]) {
    const controller = new AbortController();
    const retry = { calls: [] };
    let active;
    const request = connectedRequest(radio(true), controller.signal, () => {}, async (_, init) => {
      active = init.signal;
      controller.abort();
      return action === "scratch" ? reply(JSON.stringify({ transcript: "A", transaction: null })) :
        result(call(action, action === "draft" ? { entry: transaction } : { topic: "balances" }));
    });
    const task = action === "scratch" ?
      parseScratch("token", { text: "A", created: "2027-01-03" }, [], controller.signal, { request }) :
      ask("token", [user("Check")], records, controller.signal, request, undefined, [], retry);
    await assert.rejects(task, /Cancelled/);
    assert.equal(active.aborted, true);
    assert.deepEqual(retry.calls, []);
  }
});
