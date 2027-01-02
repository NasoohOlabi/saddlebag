import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { gunzipSync, inflateSync } from "node:zlib";
import { ask, chatPreferences } from "../src/agent.ts";
import { expandRequest, profiles, vocabulary } from "../src/assistant-protocol.ts";
import { forgetChatBase, restoreSession } from "../src/kestrel.ts";
import { parseScratch } from "../src/scratch-ai.ts";

const token = "synthetic";
const signal = () => new AbortController().signal;
const base = "abcdefgh12345678";
const common = Buffer.from(vocabulary);

test("a long multilingual base is bounded to the last 32 KiB and never truncates the actual input", async () => {
  signedIn();
  const text = Array.from({ length: 2700 }, (_, i) => "العملية " + i + " / USD").join("\n");
  const history = [user(text), question];
  let prev;
  await ask(token, history, [], signal(), async (url, opts) => {
    prev = decode(url, opts).bytes;
    assert.ok(prev.length > 32768);
    return answer({ "Saddlebag-Base": base });
  });
  const next = [user(text.slice(-8000)), question];
  await ask(token, next, [], signal(), async (url, opts) => {
    const { data } = decode(url, opts, prev);
    assert.deepEqual(data.input.slice(1), next);
    return answer();
  });
});
const user = content => ({ role: "user", content });
const question = user("List the transactions and explain how transfers affect monthly expenses. " +
  "راجع الحسابات والمبالغ بالدولار والليرة السورية قبل تقديم الإجابة.");
const messages = [question, { role: "assistant", content: "مصروفات" }, user("لماذا؟")];
const ok = (output, headers) => Response.json({ status: "completed", output }, { headers });
const answer = (headers = {}) => ok([{ type: "message", content: [{ type: "output_text", text: "OK" }] }], headers);
const signedIn = (id = token, stable = true) => restoreSession({ read: () => id, write: () => assert.fail("unexpected write") }, stable);
const route = "/v1/saddlebag/responses";

test("older gateways get the full request only after an unknown route, with no probing round trip", async () => {
  signedIn();
  let requests = 0, compact;
  const settings = chatPreferences("gpt-6-luna", "low", true);
  const post = async (url, opts) => {
    if (++requests === 1) {
      compact = decode(url, opts).data;
      return new Response("Not Found\n", { status: 404 });
    }
    assert.equal(new URL(url).pathname, "/v1/responses");
    assert.equal(opts.headers.Prefer, "return=minimal");
    const full = JSON.parse(gunzipSync(opts.body));
    assert.deepEqual(full, expandRequest(compact));
    assert.equal(full.service_tier, "fast");
    assert.equal(full.reasoning.effort, "low");
    return answer();
  };
  await ask(token, [question], [], signal(), post, settings);
  await ask(token, [question], [], signal(), post, settings);
  assert.equal(requests, 3);

  signedIn(token, false);
  await ask(token, [question], [], signal(), post, settings);
  assert.equal(requests, 4);
});

test("both lookup rounds retain their model, price, call ID and signed currency without notes", async () => {
  for (const id of ["gpt-5.4-mini", "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"]) {
    for (const fast of [true, false]) {
      signedIn();
      const entry = { kind: "transaction", date: "2026-03-01", amount: -12.56, currency: "USD",
        category: "Expense", description: "فطور", account: "Cash USD" };
      const records = [{ id: "PRIVATE_ID", entry: { ...entry, note: "PRIVATE_NOTE" } }];
      let calls = 0, first;
      const response = await ask(token, [question], records, signal(), async (url, opts) => {
        const { bytes, data } = decode(url, opts, first);
        assert.equal(data.model, id);
        assert.equal(data.effort, "high");
        assert.equal(data.fast, fast || undefined);
        assert.doesNotMatch(bytes.toString(), /PRIVATE_/);
        if (!calls++) {
          first = bytes;
          return ok([{ type: "function_call", name: "lookup", call_id: "call_1", arguments: '{"topic":"transactions"}' }],
            { "Saddlebag-Base": base });
        }
        assert.equal(data.input.at(-2).call_id, "call_1");
        assert.equal(data.input.at(-1).call_id, "call_1");
        assert.deepEqual(JSON.parse(data.input.at(-1).output).latest, [entry]);
        return ok([{ type: "function_call", name: "draft", call_id: "call_2",
          arguments: JSON.stringify({ entry: { ...entry, amount: -20 } }) }]);
      }, chatPreferences(id, "high", fast));
      assert.equal(calls, 2);
      assert.equal(response.draft.amount, -20);
      assert.equal(records.length, 1);
      assert.equal(records[0].entry.amount, -12.56);
    }
  }
});

test("Scratch never uses the chat base or Fast tier and keeps original text and image metadata", async () => {
  signedIn();
  await ask(token, [question], [], signal(), async () => answer({ "Saddlebag-Base": base }));
  const note = { created: "2026-12-03 15:45", text: "٢٠ دولار", id: "PRIVATE_NOTE" };
  const image = "data:image/webp;base64,abc";
  for (const [profile, images, transcriptOnly] of [
    ["scratch", [], false], ["photo", [image], false], ["receipt", [image], true], ["transcript", [], true],
  ]) {
    const result = await parseScratch(token, note, images, signal(), { ocrModel: "gpt-6.1-terra", transcriptOnly,
      request: async (url, opts) => {
        const { bytes, data } = decode(url, opts);
        assert.equal(opts.headers["Content-Encoding"], images.length ? "gzip" : "deflate");
        assert.equal(data.profile, profile);
        assert.equal(data.fast, undefined);
        assert.equal(data.model, images.length ? "gpt-6.1-terra" : "gpt-5.4-mini");
        assert.doesNotMatch(bytes.toString(), /PRIVATE_/);
        const [text, ...photos] = data.input[0].content;
        assert.deepEqual(JSON.parse(text.text), { captured: note.created, text: note.text });
        assert.deepEqual(photos, images.map(image_url => ({ type: "input_image", image_url, detail: "high" })));
        const response = { transcript: note.text, ...(!transcriptOnly && { transaction: null }) };
        return ok([{ type: "message", content: [{ type: "output_text", text: JSON.stringify(response) }] }]);
      } });
    assert.equal(result.transcript, note.text);
  }
});

function decode(url, options, prev) {
  assert.equal(new URL(url).pathname, route);
  assert.equal(options.method, "POST");
  assert.equal(options.headers.Authorization, "Bearer " + token);
  assert.equal(options.headers["Content-Type"], "application/json");
  assert.ok(options.body instanceof ArrayBuffer);
  const key = options.headers["Saddlebag-Base"];
  assert.equal(key, prev ? base : undefined);
  const dictionary = prev ? Buffer.concat([common, prev]).subarray(-32768) : common;
  const bytes = options.headers["Content-Encoding"] === "gzip"
    ? gunzipSync(options.body) : inflateSync(options.body, { dictionary });
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  for (const field of ["tools", "instructions", "store", "text", "max_output_tokens"]) assert.ok(!(field in data));
  return { bytes, data };
}

test("the public contract matches the immutable Kestrel v1 asset", () => {
  const json = JSON.stringify({ vocabulary, profiles }, null, 2) + "\n";
  assert.equal(createHash("sha256").update(json).digest("hex"),
    "6627c754ed57d88f7afe3b95e3c76b2199bbf9cb2f0fd808ee90d55edd04085c");
});

test("stable chat omits templates, links bilingual history and keeps explanations read only", async () => {
  signedIn();
  let first;
  const settings = chatPreferences("gpt-6.1-terra", "high", true);
  await ask(token, [question], [], signal(), async (url, opts) => {
    const { bytes, data } = decode(url, opts);
    first = bytes;
    assert.equal(data.profile, "chat");
    assert.equal(data.fast, true);
    assert.deepEqual(data.input.slice(1), [question]);
    assert.ok(opts.body.byteLength < 490);
    return answer({ "Saddlebag-Base": base });
  }, settings);
  const res = await ask(token, messages, [], signal(), async (url, opts) => {
    const { data } = decode(url, opts, first);
    assert.match(data.input[0].content, /Always be concise.*Markdown.*bold/);
    assert.deepEqual(data.input.slice(1), messages);
    assert.equal(data.profile, "explain");
    assert.equal(data.model, "gpt-6.1-terra");
    assert.equal(data.effort, "high");
    assert.deepEqual(expandRequest(data).tools.map(t => t.name), ["lookup"]);
    assert.ok(opts.body.byteLength < 120);
    return answer();
  }, settings);
  assert.equal(res.content, "OK");
});

test("only an explicit missing base can resend with the public dictionary, before any paid call", async () => {
  for (const failure of ["missing", "conflict", "timeout", "server", "aborted", "upstream404", "routed404"]) {
    signedIn();
    const ctrl = new AbortController();
    let first, calls = 0, expected;
    await ask(token, [question], [], ctrl.signal, async (url, opts) => {
      first = decode(url, opts).bytes;
      return answer({ "Saddlebag-Base": base });
    });
    const send = () => ask(token, messages, [], ctrl.signal, async (url, opts) => {
      if (++calls === 2) {
        assert.equal(failure, "missing");
        assert.deepEqual(decode(url, opts).bytes, expected);
        return answer();
      }
      expected = decode(url, opts, first).bytes;
      if (failure === "timeout") throw new Error("offline");
      if (failure === "upstream404") return new Response("unknown", { status: 404 });
      if (failure === "routed404") return new Response("Not Found\n", { status: 404, headers: { "X-Request-ID": "issued" } });
      if (failure === "server") return new Response(null, { status: 502 });
      if (failure === "conflict") return new Response(null, { status: 409 });
      if (failure === "aborted") ctrl.abort();
      return new Response(null, { status: 409, headers: { "Saddlebag-Base": "missing" } });
    });
    if (failure === "missing") assert.equal((await send()).content, "OK");
    else await assert.rejects(send());
    assert.equal(calls, failure === "missing" ? 2 : 1);
  }
});

test("clearing chat, expiry and session replacement discard previous bytes", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  for (const action of [forgetChatBase, () => t.mock.timers.tick(100_000), () => signedIn()]) {
    signedIn();
    await ask(token, [question], [], signal(), async () => answer({ "Saddlebag-Base": base }));
    action();
    await ask(token, messages, [], signal(), async (url, opts) => {
      assert.deepEqual(decode(url, opts).data.input.slice(1), messages);
      return answer();
    });
  }
});
