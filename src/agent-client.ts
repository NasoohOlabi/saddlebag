import { ArrowUp, ArrowUpRight, MessagesSquare, Mic, Paperclip, Settings2, Square, Trash2 } from "lucide";
import { icon } from "./navigation.ts";
import { attachmentLimit, attachmentType, mediaAccept } from "./agent-media.ts";
import { efforts, models, supportsEffort } from "./agent-models.ts";
import { escape, money } from "./format.ts";
import type { Entry } from "./ledger.ts";
import type { AgentView, ChatMessage } from "./openai-agent.ts";
import "./agent.css";

type API = <T>(url: string, method?: string, data?: unknown) => Promise<T>;
type Dialog = (title: string, contents: string, button?: string) => HTMLDialogElement;
type BindForm = (container: ParentNode, onSubmit: (data: FormData) => Promise<void>) => void;
type ChatEvent = { type: "progress" | "error"; message: string } | { type: "done"; state: AgentView };

const billing = "https://platform.openai.com/settings/organization/billing/overview";
const suggestions = [
  "Did I record my latest salary?",
  "Compare my last counts and ledger balances",
  "How much am I up or down on my last gold purchase?",
];

function entryDetails(item: Entry) {
  const rows: [string, string][] = [];
  if ("amount" in item) rows.push(["Amount", ("amountEstimated" in item && item.amountEstimated ? "≈ " : "") + money(item.currency, item.amount)]);
  if ("account" in item) rows.push(["Account", item.account]);
  if ("date" in item) rows.push(["Date", item.date + ("dateBasis" in item ?
    item.dateBasis === "posted" ? " · payment date unknown" : item.dateBasis === "approximate" ? " · approximate" : "" : "")]);
  if (item.kind === "transaction") rows.push(["Category", item.category]);
  if (item.kind === "pendingIncome") rows.push(["Period", item.period]);
  if (item.kind === "gold") rows.push(["Weight", item.grams + " g · " + item.karat],
    ["Purchase date", item.purchasedOn ?? "Unknown"], ["Recorded", item.recordedOn],
    ["Cost", item.costUsd === null ? "Unknown" : (item.approximate ? "≈ " : "") + money("USD", item.costUsd)]);
  if (item.kind === "quote") rows.push(["Buyback price", item.karat + " · " + money("USD", item.usdPerGram) + " / g"],
    ...(item.source ? [["Source", item.source] as [string, string]] : []));
  if (item.note) rows.push(["Note", item.note]);
  return "<dl>" + rows.map(([label, value]) => "<dt>" + label + "</dt><dd>" + escape(value) + "</dd>").join("") + "</dl>";
}

function entryTitle(item: Entry) {
  if (item.kind === "balance") return "Balance count";
  if (item.kind === "quote") return "Gold buyback quote";
  return item.description + (item.kind === "pendingIncome" ? " · pending income" : "");
}

const usageDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 6 });
function price(usd: number) {
  return usd > 0 && usd < 0.000001 ? "under $0.000001" : usageDollars.format(usd);
}

function costDetails(cost: ChatMessage["cost"]) {
  if (!cost) return '<small>Cost unavailable for this earlier reply</small>';
  if (!cost.usd && cost.partial) return '<small>Usage unavailable</small>';
  const counts = [
    models[cost.model], cost.requests + (cost.requests === 1 ? " request" : " requests"),
    cost.input.toLocaleString("en-US") + " input tokens", cost.output.toLocaleString("en-US") + " output tokens",
    cost.cached + " cached reads", cost.writes + " cache writes",
  ];
  if (cost.audioSeconds !== undefined) counts.push(cost.audioSeconds + "s transcription");
  return '<details class="agent-cost"><summary>' + (cost.partial ? "Partial estimate " : "Est. ") + price(cost.usd) +
    '</summary><small>' + escape(counts.join(" · ")) + (cost.partial ? ". Some usage was unavailable." : "") + "</small></details>";
}

function messageHTML(message: ChatMessage, index: number, assistant: string) {
  if (message.role === "status") return '<p class="agent-ledger-status">' + escape(message.text) + "</p>";
  const attachment = message.attachment;
  const media = attachment ? '<div class="agent-message-file">' + (attachment.kind === "image" ? "Image" : "Audio") + " · " + escape(attachment.name) + "</div>" : "";
  const transcript = attachment?.transcript ? '<details class="agent-transcript"><summary>Transcript</summary><p dir="auto">' + escape(attachment.transcript) + "</p></details>" : "";
  return '<article class="agent-message ' + message.role + '"><span class="agent-speaker">' + (message.role === "user" ? "You" : assistant) +
    "</span>" + media + (message.text ? '<p class="agent-message-text" dir="auto">' + escape(message.text) + "</p>" : "") + transcript +
    (message.role === "assistant" ? costDetails(message.cost) + '<div class="agent-message-actions"><button type="button" class="secondary" data-copy="' + index +
      '">Copy</button>' + ("speechSynthesis" in window ? '<button type="button" class="secondary" data-speak="' + index + '">Read aloud</button>' : "") + "</div>" : "") +
    "</article>";
}

async function streamReply(form: FormData, signal: AbortSignal, progress: (text: string) => void) {
  const response = await fetch("/api/agent/message", { method: "POST", body: form, signal });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || "Couldn’t send the message. Try again.");
  }
  if (!response.body) throw new Error("The agent’s response is unavailable.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line) as ChatEvent;
        if (event.type === "done") return event.state;
        if (event.type === "error") throw new Error(event.message);
        progress(event.message);
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
  throw new Error("The connection dropped before the agent replied. Try again.");
}

export async function showAgent(root: HTMLElement, api: API, dialog: Dialog, bindForm: BindForm, changed: () => void) {
  let state = await api<AgentView>("/api/agent");
  let attachment: File | undefined;
  let previewUrl = "";
  let sending: AbortController | undefined;
  let recorder: MediaRecorder | undefined;
  let recordingTimer = 0;
  let requestingMic = false;
  let reviewing = false;
  let savingChoice = false;

  const assistant = state.managed ? "Ron" : "Agent";
  root.innerHTML = '<div class="agent-frame"><header class="agent-heading"><h1>' + assistant + '</h1>' +
    '<a href="' + billing + '" target="_blank" rel="noopener noreferrer">OpenAI balance ' + icon(ArrowUpRight) + '</a>' +
    '<button type="button" class="secondary" data-credit>Usage</button>' +
    (state.managed ? "" : '<button type="button" class="text" aria-label="Agent settings" title="Agent settings" data-settings>' + icon(Settings2) + '</button>') +
    '<button type="button" class="text" data-clear aria-label="Clear chat" title="Clear chat">' + icon(Trash2) + '</button></header>' +
    '<main class="agent-main">' +
    '<div class="agent-timeline"><div class="agent-content"><div class="agent-messages" role="log" aria-label="Conversation"></div>' +
    '<div class="agent-review"></div></div></div><div class="agent-bottom"><p class="agent-feedback" role="status"></p>' +
    '<form class="agent-composer" aria-label="Send a message"><div class="agent-preview" hidden></div>' +
    '<label class="sr-only" for="agent-prompt">Message</label><textarea id="agent-prompt" name="text" rows="2" dir="auto" maxlength="8000" placeholder="Message ' + assistant + '"></textarea>' +
    '<div class="agent-controls"><div class="agent-media"><input type="file" id="agent-file" accept="' + mediaAccept + '" hidden>' +
    '<button type="button" class="text" aria-label="Attach" title="Attach image or audio" data-attach>' + icon(Paperclip) + '</button>' +
    '<button type="button" class="text" data-record></button></div>' +
    '<div class="agent-choice"><select aria-label="Model" title="Model" data-model>' +
    Object.entries(models).map(([id, label]) => '<option value="' + id + '">' + label + '</option>').join("") +
    '</select><select aria-label="Reasoning effort" title="Reasoning effort" data-effort></select></div>' +
    '<button type="button" aria-label="Stop reply" title="Stop reply" data-stop hidden>' + icon(Square) + '</button>' +
    '<button type="submit" aria-label="Send" title="Send" data-send>' + icon(ArrowUp) + '</button></div></form>' +
    '<div class="agent-connect" hidden><button type="button" data-connect>Connect OpenAI</button><small>Your key is stored encrypted. Chat and attachments are sent to OpenAI.</small></div>' +
    (state.managed ? '<small>OpenAI receives your messages, attachments and relevant ledger data.</small>' : "") +
    '</div></main></div>';

  const form = root.querySelector<HTMLFormElement>(".agent-composer")!;
  const prompt = form.querySelector("textarea")!;
  const fileInput = form.querySelector<HTMLInputElement>("#agent-file")!;
  const preview = form.querySelector<HTMLElement>(".agent-preview")!;
  const send = form.querySelector<HTMLButtonElement>("[data-send]")!;
  const attach = form.querySelector<HTMLButtonElement>("[data-attach]")!;
  const record = form.querySelector<HTMLButtonElement>("[data-record]")!;
  const stop = form.querySelector<HTMLButtonElement>("[data-stop]")!;
  const clear = root.querySelector<HTMLButtonElement>("[data-clear]")!;
  const creditButton = root.querySelector<HTMLButtonElement>("[data-credit]")!;
  const model = root.querySelector<HTMLSelectElement>("[data-model]")!;
  const effort = root.querySelector<HTMLSelectElement>("[data-effort]")!;
  const timeline = root.querySelector<HTMLElement>(".agent-timeline")!;
  const messages = root.querySelector<HTMLElement>(".agent-messages")!;
  const review = root.querySelector<HTMLElement>(".agent-review")!;
  const connect = root.querySelector<HTMLElement>(".agent-connect")!;
  const feedback = root.querySelector<HTMLElement>(".agent-feedback")!;

  function controls() {
    const recording = recorder?.state === "recording";
    const unavailable = Boolean(sending || recording || requestingMic || reviewing || savingChoice);
    model.disabled = effort.disabled = unavailable;
    creditButton.disabled = unavailable;
    const settingsButton = root.querySelector<HTMLButtonElement>("[data-settings]");
    if (settingsButton) settingsButton.disabled = unavailable;
    root.querySelector<HTMLButtonElement>("[data-connect]")!.disabled = unavailable;
    send.hidden = Boolean(sending);
    send.disabled = unavailable || (!prompt.value.trim() && !attachment);
    attach.disabled = unavailable;
    prompt.readOnly = Boolean(sending || reviewing);
    record.disabled = Boolean(sending || requestingMic || reviewing);
    record.ariaLabel = record.title = recording ? "Stop recording" : "Record voice";
    record.innerHTML = icon(recording ? Square : Mic);
    record.setAttribute("aria-pressed", String(Boolean(recording)));
    stop.hidden = !sending;
    clear.disabled = unavailable || !state.messages.length;
    for (const button of review.querySelectorAll("button")) button.disabled = unavailable;
  }

  function setAttachment(file?: File) {
    if (file && (!attachmentType(file) || !file.size || file.size > attachmentLimit)) {
      feedback.textContent = "Choose a JPEG, PNG, WebP or audio file up to 8 MB.";
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = file ? URL.createObjectURL(file) : "";
    attachment = file;
    preview.replaceChildren();
    preview.hidden = !file;
    if (file) {
      const visual = document.createElement(attachmentType(file)?.startsWith("image/") ? "img" : "audio");
      visual.src = previewUrl;
      if (visual instanceof HTMLImageElement) visual.alt = "Image to send";
      else { visual.controls = true; visual.preload = "metadata"; }
      const name = document.createElement("span");
      name.textContent = file.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove attachment");
      remove.addEventListener("click", () => setAttachment());
      preview.append(visual, name, remove);
      feedback.textContent = "";
    }
    controls();
  }

  function showChoice() {
    model.value = state.selection.model;
    effort.replaceChildren(...Object.entries(efforts)
      .filter(([id]) => supportsEffort(state.selection.model, id))
      .map(([id, label]) => new Option(label, id)));
    effort.value = state.selection.effort;
  }

  async function saveChoice() {
    const nextModel = model.value as AgentView["selection"]["model"];
    const nextEffort = supportsEffort(nextModel, effort.value) ? effort.value : "low";
    savingChoice = true;
    controls();
    feedback.textContent = "Saving…";
    try {
      state = await api("/api/agent/settings", "PATCH", { selection: { model: nextModel, effort: nextEffort } });
      feedback.textContent = "";
      draw(false);
    } catch (error) {
      showChoice();
      report(error);
    } finally {
      savingChoice = false;
      controls();
    }
  }
  model.addEventListener("change", saveChoice);
  effort.addEventListener("change", saveChoice);

  function estimate() {
    if (!state.credit) return "";
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Damascus", dateStyle: "short" }).format(new Date());
    if (state.credit.expires && today >= state.credit.expires) return "<p>The saved credit has expired.</p>";
    return "<p>Estimated credit left · <strong>" + price(Math.max(0, state.credit.amount - state.spent)) + "</strong></p>";
  }

  creditButton.addEventListener("click", () => {
    const { credit, spent, partial } = state;
    const snapshot = credit ? '<p>Starting credit of ' + price(credit.amount) + " recorded on " +
      escape(new Date(credit.recorded).toLocaleDateString("en-US", { timeZone: "Asia/Damascus", dateStyle: "medium" })) +
      (credit.expires ? " · expires " + escape(credit.expires) : "") + ".</p>" : "";
    const box = dialog("Saddlebag usage",
      estimate() + snapshot + '<p>Estimated spend · <strong>' + price(spent) + "</strong></p>" +
      (partial ? "<p>Some usage was unavailable. The estimate may be high.</p>" : "") +
      '<p class="muted">Estimates use standard rates for new messages in Saddlebag and linked Telegram chats. Other apps, earlier usage and credit changes can affect your balance.</p>' +
      '<a href="' + billing + '" target="_blank" rel="noopener noreferrer">Check OpenAI Billing ↗</a>' +
      '<label>Current API credit (USD)<input name="amount" type="number" inputmode="decimal" step="any" min="0" max="100000000" required></label>' +
      '<label>Expiration date (optional)<input name="expires" type="date"></label>' +
      '<small>Saving starts a new estimate from this amount.</small>', "Update estimate");
    bindForm(box, async data => {
      state = await api("/api/agent/settings", "PATCH", {
        credit: { amount: Number(data.get("amount")), expires: data.get("expires") || undefined },
      });
      box.close();
      draw(false);
    });
  });

  let scrollOnResume = false;
  function draw(scroll = true) {
    creditButton.hidden = !state.connected;
    showChoice();
    form.hidden = !state.connected;
    connect.hidden = state.connected;
    messages.innerHTML = state.messages.length ? state.messages.map((message, index) => messageHTML(message, index, assistant)).join("") :
      '<div class="agent-empty">' + icon(MessagesSquare) + '<h2>What would you like to check?</h2>' +
      (state.connected ? '<div class="agent-suggestions">' + suggestions.map((text, index) =>
        '<button type="button" class="secondary" data-suggestion="' + index + '">' + escape(text) + "</button>").join("") + "</div>" :
        "<p>Connect an OpenAI key to ask about your ledger, attach a receipt or send a voice message.</p>") + "</div>";

    const draft = state.draft;
    review.innerHTML = draft?.status === "pending" ?
      '<details class="agent-proposal" open><summary>Review ' + draft.changes.length +
      (draft.changes.length === 1 ? " ledger change" : " ledger changes") + '</summary><div class="agent-changes">' +
      draft.changes.map(change => '<section><h3>' + ("id" in change ? "Update" : "Add") + " · " + escape(entryTitle(change.after)) + "</h3>" +
        entryDetails(change.after) + ("id" in change ? '<details><summary>Previous entry</summary><h4>' + escape(entryTitle(change.before)) +
          "</h4>" + entryDetails(change.before) + "</details>" : "") + "</section>").join("") +
      '</div><div class="actions"><button type="button" data-approve>Save to ledger</button>' +
      '<button class="secondary" type="button" data-discard>Discard</button></div></details>' : "";

    if (scroll && root.hidden) scrollOnResume = true;
    else if (scroll) timeline.scrollTop = timeline.scrollHeight;
    controls();
  }

  function settings() {
    const box = dialog("Agent settings",
      '<p class="muted">Use your own OpenAI API key. OpenAI receives your messages, selected ledger data and attachments.</p>' +
      '<label>OpenAI API key<input name="key" type="password" maxlength="515" autocomplete="off" spellcheck="false" placeholder="' +
      (state.connected ? "Connected · enter a new key to replace" : "sk-…") + '"></label>' +
      '<label>Standing preferences<textarea name="preferences" maxlength="2000" rows="3" placeholder="For example, use new SYP when I say NSP.">' +
      escape(state.preferences) + "</textarea></label>" +
      (state.connected ? '<div><button class="secondary" type="button" data-disconnect>Disconnect key</button></div>' : ""), "Save settings");
    bindForm(box, async data => {
      const key = String(data.get("key") ?? "").trim();
      if (!key && !state.connected) throw new Error("Enter your OpenAI API key.");
      state = await api("/api/agent/settings", "PATCH", { ...(key ? { key } : {}), preferences: data.get("preferences") });
      box.close();
      draw();
    });
    box.querySelector<HTMLButtonElement>("[data-disconnect]")?.addEventListener("click", async event => {
      const button = event.currentTarget as HTMLButtonElement;
      button.disabled = true;
      try {
        state = await api("/api/agent/settings", "PATCH", { key: null });
        box.close();
        draw();
      } catch (error) {
        box.querySelector(".feedback")!.textContent = error instanceof Error ? error.message : "Couldn’t disconnect the key.";
        button.disabled = false;
      }
    });
  }

  function report(error: unknown) {
    feedback.textContent = error instanceof Error ? error.message : "Couldn’t complete that action.";
  }

  root.querySelector("[data-settings]")?.addEventListener("click", settings);
  root.querySelector("[data-connect]")?.addEventListener("click", settings);
  clear.addEventListener("click", () => {
    const box = dialog("Clear this chat?", "<p>This clears your conversation and any proposed changes.</p>", "Clear chat");
    bindForm(box, async () => {
      state = await api("/api/agent/history", "DELETE");
      feedback.textContent = "";
      box.close();
      draw();
    });
  });
  messages.addEventListener("click", async event => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!target) return;
    if (target.dataset.suggestion !== undefined) {
      prompt.value = suggestions[Number(target.dataset.suggestion)];
      prompt.focus();
      controls();
    } else if (target.dataset.copy !== undefined) {
      try {
        await navigator.clipboard.writeText(state.messages[Number(target.dataset.copy)].text);
        feedback.textContent = "Copied reply.";
      } catch (error) { report(error); }
    } else if (target.dataset.speak !== undefined) {
      const text = state.messages[Number(target.dataset.speak)].text;
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); return; }
      const speech = new SpeechSynthesisUtterance(text);
      speech.lang = /\p{Script=Arabic}/u.test(text) ? "ar" : "en";
      speechSynthesis.speak(speech);
    }
  });

  review.addEventListener("click", async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button || !state.draft || reviewing || sending) return;
    const approve = button.hasAttribute("data-approve");
    reviewing = true;
    feedback.textContent = approve ? "Saving ledger changes…" : "";
    controls();
    try {
      state = await api("/api/agent/draft/" + state.draft.id, "POST", { approve });
      if (approve) changed();
      feedback.textContent = "";
      draw();
    } catch (error) { report(error); }
    finally { reviewing = false; controls(); }
  });

  attach.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    if (fileInput.files?.[0]) setAttachment(fileInput.files[0]);
    fileInput.value = "";
  });
  prompt.addEventListener("paste", event => {
    if (sending || recorder?.state === "recording") return;
    const file = event.clipboardData?.files[0];
    if (file) { event.preventDefault(); setAttachment(file); }
  });
  prompt.addEventListener("input", controls);
  prompt.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && matchMedia("(pointer: fine)").matches) {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit();
    }
  });
  record.hidden = typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia;
  record.addEventListener("click", async () => {
    if (recorder?.state === "recording") { recorder.stop(); return; }
    requestingMic = true;
    controls();
    let media: MediaStream | undefined;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (root.hidden) { media.getTracks().forEach(track => track.stop()); return; }
      const format = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(type => MediaRecorder.isTypeSupported(type));
      const active = new MediaRecorder(media, format ? { mimeType: format } : undefined);
      const chunks: Blob[] = [];
      active.addEventListener("dataavailable", event => { if (event.data.size) chunks.push(event.data); });
      active.addEventListener("stop", () => {
        clearTimeout(recordingTimer);
        media?.getTracks().forEach(track => track.stop());
        recorder = undefined;
        const type = active.mimeType.split(";")[0];
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        setAttachment(new File(chunks, "Voice message." + extension, { type }));
        controls();
      });
      active.addEventListener("error", () => {
        clearTimeout(recordingTimer);
        media?.getTracks().forEach(track => track.stop());
        recorder = undefined;
        feedback.textContent = "Couldn’t record audio. You can attach an audio file.";
        controls();
      });
      active.start();
      recorder = active;
      recordingTimer = window.setTimeout(() => { if (active.state === "recording") active.stop(); }, 120000);
      feedback.textContent = "Recording…";
    } catch {
      media?.getTracks().forEach(track => track.stop());
      feedback.textContent = "Couldn’t access the microphone. Check its permissions or attach an audio file.";
    } finally { requestingMic = false; controls(); }
  });

  stop.addEventListener("click", () => sending?.abort());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (send.disabled) return;
    const originalText = prompt.value;
    const originalFile = attachment;
    const text = originalText.trim();
    const data = new FormData();
    data.set("text", text);
    data.set("model", state.selection.model);
    data.set("effort", state.selection.effort);
    if (attachment) data.set("attachment", attachment);
    const optimistic: ChatMessage = {
      role: "user", text, ...(attachment ? { attachment: {
        name: attachment.name, kind: attachmentType(attachment)?.startsWith("image/") ? "image" : "audio",
      } } : {}),
    };
    if (!state.messages.length) messages.replaceChildren();
    messages.insertAdjacentHTML("beforeend", messageHTML(optimistic, state.messages.length, assistant));
    timeline.scrollTop = timeline.scrollHeight;
    sending = new AbortController();
    prompt.value = "";
    setAttachment();
    feedback.textContent = "Sending…";
    controls();
    try {
      state = await streamReply(data, sending.signal, text => { feedback.textContent = text; });
      feedback.textContent = "";
    } catch (error) {
      prompt.value = originalText;
      setAttachment(originalFile);
      feedback.textContent = sending.signal.aborted ? "Stopped. Your message is ready to resend." : "";
      if (!sending.signal.aborted) report(error);
      state = await api<AgentView>("/api/agent").catch(() => state);
    } finally {
      sending = undefined;
      draw();
    }
  });

  root.addEventListener("resume-chat", async () => {
    if (scrollOnResume) {
      timeline.scrollTop = timeline.scrollHeight;
      scrollOnResume = false;
    }
    const before = state;
    if (sending || reviewing || savingChoice) return;
    const latest = await api<AgentView>("/api/agent").catch(() => null);
    if (!latest || state !== before || sending || reviewing || savingChoice) return;
    const updated = JSON.stringify(latest.messages) !== JSON.stringify(before.messages);
    state = latest;
    draw(updated);
  });
  root.addEventListener("pause-chat", () => {
    if (recorder?.state === "recording") recorder.stop();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  });
  window.addEventListener("pagehide", () => {
    if (recorder?.state === "recording") recorder.stop();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    sending?.abort();
  });
  const viewport = window.visualViewport;
  const frame = root.querySelector<HTMLElement>(".agent-frame")!;
  viewport?.addEventListener("resize", () => {
    if (viewport.scale === 1) frame.style.height = "calc(" + viewport.height + "px - var(--tabs))";
  });
  draw();
}
