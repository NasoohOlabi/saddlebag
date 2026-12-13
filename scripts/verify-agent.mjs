import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const fakeKey = "sk-fixture-" + "a".repeat(36);
const audio = Buffer.from("RIFF\x24\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\0\0\0\0");

if (import.meta.main) await verify();
else installOpenAIFixture();

function installOpenAIFixture() {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.openai.com/v1/")) return nativeFetch(url, options);
    if (new Headers(options.headers).get("authorization") !== "Bearer " + fakeKey) {
      return Response.json({ error: "invalid key" }, { status: 401 });
    }
    if (String(url).endsWith("/models/gpt-6.2-sol")) return Response.json({ id: "gpt-6.2-sol" });
    if (String(url).endsWith("/audio/transcriptions")) {
      assert.equal(options.body.get("model"), "gpt-transcribe");
      assert.ok(options.body.get("file").size);
      return Response.json({ text: "What is my current balance?", usage: { type: "duration", seconds: 60 } });
    }
    assert.ok(String(url).endsWith("/responses"));
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.ok(body.include.includes("reasoning.encrypted_content"));
    assert.ok(body.tools.some(tool => tool.name === "read_imported_sheet" && tool.parameters.type === "object"));
    const message = body.input.findLast(item => item.role === "user");
    const text = message.content.find(item => item.type === "input_text").text;
    assert.equal(body.model, text === "Check managed instructions" ? "gpt-6-luna" : "gpt-6.2-sol");
    assert.equal(body.reasoning.effort, text === "Check higher effort" ? "high" : "low");
    if (text === "Check managed instructions") {
      assert.equal(body.input[1].role, "developer");
      assert.equal(body.input[1].content, "Synthetic owner instructions");
    } else if (text === "Check private setup") {
      assert.ok(!JSON.stringify(body.input).includes("Synthetic owner instructions"));
    }
    const outputs = body.input.filter(item => item.type === "function_call_output");
    const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 }, output_tokens: 50 };
    const reply = text => Response.json({
      status: "completed", usage, output: [{ type: "message", content: [{ type: "output_text", text }] }],
    });
    const call = (name, args, index) => Response.json({ status: "completed", usage, output: [
      { type: "reasoning", id: "rs_fixture_" + index, encrypted_content: "fixture" },
      { type: "function_call", name, call_id: "call_" + index, arguments: JSON.stringify(args) },
    ] });
    if (message.content.some(item => item.type === "input_image")) {
      assert.match(message.content.find(item => item.type === "input_image").image_url, /^data:image\/png;base64,/);
      return reply("I can read this image.");
    }
    if (text.includes("Wait a moment")) await new Promise(resolve => setTimeout(resolve, 600));
    if (!outputs.length) return call("get_balances", {}, 0);
    assert.ok(body.input.some(item => item.encrypted_content === "fixture"));
    if (text.includes("Voice message transcript:")) {
      assert.match(text, /What is my current balance/);
      return reply("I transcribed the recording.");
    }
    if (text.includes("reconcile")) {
      if (outputs.length === 1) return call("draft_ledger_changes", { actions: [
        ...(text.includes("after the correction") ? [] : [
          { action: "add", entry: { kind: "balance", date: "2026-12-09", account: "Cash USD", currency: "USD", amount: 2040 } },
        ]),
        { action: "reconcile", date: "2026-12-09", account: "Cash USD", currency: "USD", countedAmount: 2040 },
      ] }, 1);
      assert.equal(JSON.parse(outputs.at(-1).output).status, "pending approval");
      return reply("Review the count and reconciliation adjustment.");
    }
    return reply("Your balance: " + outputs[0].output);
  };
}

async function verify() {
  const origin = new URL(process.argv[2] ?? "http://127.0.0.1:55373").origin;
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Use a disposable local service with the fixture.");
  const id = randomBytes(6).toString("hex");
  function request(path, { method = "GET", cookie, data, body, caller = origin } = {}) {
    return fetch(origin + path, { method, headers: {
      Origin: caller, ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}),
    }, body: data ? JSON.stringify(data) : body });
  }
  async function signUp(name) {
    const result = await request("/api/auth/sign-up/email", { method: "POST", data: {
      email: name + id + "@example.org", password: randomBytes(22).toString("base64url"), name,
    } });
    assert.equal(result.status, 200);
    return result.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  }
  const owner = await signUp("agent-owner");
  const other = await signUp("agent-other");
  const read = async (path, cookie = owner) => (await request(path, { cookie })).json();
  const change = (path, data, cookie = owner, method = "POST") => request(path, { method, cookie, data });
  async function beginMessage(text, cookie = owner, file) {
    const form = new FormData();
    form.set("text", text);
    if (file) form.set("attachment", file);
    const response = await request("/api/agent/message", { method: "POST", cookie, body: form });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /ndjson/);
    return async () => (await response.text()).trim().split("\n").map(line => JSON.parse(line)).at(-1);
  }
  async function ask(text, cookie, file) {
    const finish = await beginMessage(text, cookie, file);
    const event = await finish();
    assert.equal(event.type, "done", JSON.stringify(event));
    return event.state;
  }

  assert.equal((await request("/api/agent")).status, 401);
  assert.equal((await request("/api/agent/settings", { method: "PATCH", cookie: owner, caller: "https://example.net", data: { key: fakeKey } })).status, 403);
  assert.equal((await change("/api/agent/settings", { key: "sk-invalid-" + "z".repeat(32) }, owner, "PATCH")).status, 422);
  assert.equal((await change("/api/agent/settings", { key: fakeKey, preferences: "Sample preference" }, owner, "PATCH")).status, 200);
  assert.equal((await read("/api/agent", other)).connected, false);
  assert.equal((await read("/api/agent")).preferences, "Sample preference");
  assert.ok(!JSON.stringify(await read("/api/agent")).includes(fakeKey));
  assert.equal((await change("/api/agent/settings", { key: fakeKey }, other, "PATCH")).status, 200);

  const salary = { kind: "transaction", date: "2026-12-03", account: "Cash USD", amount: 1900, currency: "USD", category: "Income", description: "November salary" };
  assert.equal((await change("/api/agent/settings", { credit: { amount: 9.99 } }, owner, "PATCH")).status, 200);
  assert.equal((await read("/api/agent", other)).credit, null);
  assert.equal((await change("/api/entries", salary)).status, 201);
  const balances = await ask("My balance");
  assert.equal(balances.credit.amount, 9.99);
  assert.equal(balances.spent, 0.00434);
  assert.equal(balances.messages.at(-1).cost.requests, 2);
  assert.equal(balances.messages.at(-1).cost.usd, balances.spent);
  assert.match(balances.messages.at(-1).text, /1900/);
  assert.doesNotMatch((await ask("My balance", other)).messages.at(-1).text, /1900/);

  const state = await ask("Please reconcile");
  assert.equal(state.draft.status, "pending");
  assert.equal(state.draft.changes[1].after.amount, 140);
  assert.equal((await read("/api/dashboard")).book[0].amount, 1900);
  const proposal = "/api/agent/draft/" + state.draft.id;
  assert.equal((await change(proposal, { approve: true }, other)).status, 409);
  const approvals = await Promise.all([change(proposal, { approve: true }), change(proposal, { approve: true })]);
  assert.ok(approvals.every(response => response.status === 200));
  const dashboard = await read("/api/dashboard");
  assert.equal(dashboard.book[0].amount, 2040);
  assert.equal(dashboard.balances[0].amount, 2040);
  assert.equal(dashboard.entries.length, 3);

  assert.equal((await change("/api/entries", { ...salary, description: "Different account", account: "Bank" })).status, 201);
  const local = await change("/api/entries", { ...salary, description: "Later correction", amount: 15 });
  assert.equal(local.status, 201);
  const pending = await ask("Please reconcile after the correction");
  assert.equal((await change("/api/entries", { ...salary, description: "Concurrent correction", amount: -20, category: "Expense" })).status, 201);
  assert.equal((await change("/api/agent/draft/" + pending.draft.id, { approve: true })).status, 409);

  const image = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), new Uint8Array(70 * 1024)], "receipt.png", { type: "image/png" });
  assert.match((await ask("Read the receipt", owner, image)).messages.at(-1).text, /read this image/);
  const voice = await ask("", owner, new File([audio], "voice.wav", { type: "audio/wav" }));
  assert.equal(voice.messages.at(-2).attachment.transcript, "What is my current balance?");
  assert.ok(Math.abs(voice.messages.at(-1).cost.usd - 0.00884) < 1e-10);
  assert.match(voice.messages.at(-1).text, /transcribed/);
  const working = await beginMessage("Wait a moment");
  const blocked = await beginMessage("Second concurrent request");
  assert.match((await blocked()).message, /already working/);
  assert.equal((await working()).type, "done");
  const beforeClear = await read("/api/agent");
  assert.equal((await change("/api/agent/history", undefined, owner, "DELETE")).status, 200);
  assert.equal((await read("/api/agent")).spent, beforeClear.spent);
  assert.deepEqual((await read("/api/agent")).messages, []);
  assert.equal((await read("/api/agent")).preferences, "Sample preference");
  assert.equal((await change("/api/agent/settings", { key: null }, owner, "PATCH")).status, 200);
  assert.equal((await read("/api/agent")).connected, false);
  if (process.env.DATABASE_URL) {
    const database = new URL(process.env.DATABASE_URL);
    assert.ok(["localhost", "127.0.0.1"].includes(database.hostname) && database.pathname.endsWith("_check"));
    const { pool } = await import("../src/db.ts");
    const { agentView, agentConfigured, saveAgentSettings, sendAgentMessage } = await import("../src/agent.ts");
    const { rows } = await pool.query('SELECT id FROM "user" WHERE email=$1', ["agent-owner" + id + "@example.org"]);
    const ownerId = rows[0].id;
    const otherId = (await pool.query('SELECT id FROM "user" WHERE email=$1', ["agent-other" + id + "@example.org"])).rows[0].id;
    installOpenAIFixture();
    process.env.OPENAI_API_KEY = fakeKey;
    process.env.SADDLEBAG_AGENT_INSTRUCTIONS = "Synthetic owner instructions";
    delete process.env.OPENAI_OWNER_ID;
    assert.equal(await agentConfigured(ownerId), false);
    process.env.OPENAI_OWNER_ID = ownerId;
    await pool.query("DELETE FROM ledger_assistant WHERE owner=$1", [ownerId]);
    assert.equal((await agentView(ownerId)).managed, true);
    assert.equal(await agentConfigured(ownerId), true);
    assert.equal((await agentView(otherId)).managed, false);
    await assert.rejects(saveAgentSettings(ownerId, { key: null }), /managed on the server/);
    const managed = await sendAgentMessage(ownerId, "Check managed instructions");
    assert.equal(managed.connected, true);
    assert.ok(!JSON.stringify(managed).includes(fakeKey));
    assert.ok(!JSON.stringify(managed).includes("Synthetic owner instructions"));
    assert.deepEqual(managed.selection, { model: "gpt-6-luna", effort: "low" });
    const selection = { model: "gpt-6.2-sol", effort: "high" };
    await saveAgentSettings(ownerId, { selection });
    assert.deepEqual((await agentView(ownerId)).selection, selection);
    await sendAgentMessage(ownerId, "Check higher effort");
    await sendAgentMessage(otherId, "Check private setup");
    await saveAgentSettings(otherId, { key: null });
    await assert.rejects(sendAgentMessage(otherId, "Check private setup"), /Connect your OpenAI key/);
    await pool.end();
    console.info("Managed key, private instructions, first message and account isolation passed.");
  }
  console.info("Agent key isolation, image/audio input, tool loop, approval, concurrent turns, stale draft and history checks passed.");
}
