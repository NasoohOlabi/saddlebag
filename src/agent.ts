import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { config } from "./auth.ts";
import { newCost } from "./agent-cost.ts";
import { ledgerFingerprint } from "./agent-draft.ts";
import type { Draft } from "./agent-draft.ts";
import { defaultChoice, efforts, models, supportsEffort } from "./agent-models.ts";
import type { ModelChoice } from "./agent-models.ts";
import { addEntry, inTransaction, ledger, lockLedger, pool, replaceEntry } from "./db.ts";
import { AgentError, runAgent, verifyOpenAIKey } from "./openai-agent.ts";
import type { AgentProgress, AgentView, ChatMessage } from "./openai-agent.ts";

type State = {
  credit: AgentView["credit"]; spent: string; partial: boolean;
  credential: string | null; preferences: string; selection: ModelChoice | null;
  messages: ChatMessage[]; draft: Draft | null; busy?: boolean;
};
const stateColumns = "credential, preferences, selection, messages, draft, credit, spent, partial";
const encryptionKey = Buffer.from(hkdfSync("sha256", config.AUTH_SECRET, "", "saddlebag/openai-api-key/v1", 32));
const maxMessages = 60;

function managedKey(owner: string) {
  if (owner !== process.env.OPENAI_OWNER_ID?.trim()) return undefined;
  return process.env.OPENAI_API_KEY?.trim() || undefined;
}

function seal(owner: string, key: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv).setAAD(Buffer.from(owner));
  const payload = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64");
}

function unseal(owner: string, credential: string) {
  try {
    const bytes = Buffer.from(credential, "base64");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, bytes.subarray(0, 12))
      .setAAD(Buffer.from(owner)).setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new AgentError("Reconnect your OpenAI key in Agent settings.", 422);
  }
}

function stateView(owner: string, state?: State): AgentView {
  const draft = state?.draft;
  const managed = Boolean(managedKey(owner));
  return {
    credit: state?.credit ?? null, spent: Number(state?.spent ?? 0), partial: state?.partial ?? false,
    selection: state?.selection ?? defaultChoice(managed),
    managed, connected: managed || Boolean(state?.credential), preferences: state?.preferences ?? "", messages: state?.messages ?? [],
    draft: draft ? { id: draft.id, status: draft.status, changes: draft.changes } : null,
  };
}

export async function agentView(owner: string) {
  const result = await pool.query<State>(`SELECT ${stateColumns} FROM ledger_assistant WHERE owner=$1`, [owner]);
  return stateView(owner, result.rows[0]);
}

export async function agentConfigured(owner: string) {
  if (managedKey(owner)) return true;
  return (await pool.query("SELECT 1 FROM ledger_assistant WHERE owner=$1 AND credential IS NOT NULL", [owner])).rowCount === 1;
}

export const choiceSchema = z.object({
  model: z.enum(Object.keys(models) as (keyof typeof models)[]),
  effort: z.enum(Object.keys(efforts) as (keyof typeof efforts)[]),
}).refine(({ model, effort }) => supportsEffort(model, effort));

export const settingsSchema = z.object({
  credit: z.object({ amount: z.number().min(0).max(1e8), expires: z.iso.date().optional() }).optional(),
  key: z.string().trim().regex(/^sk-[\w-]{16,512}$/).nullable().optional(),
  preferences: z.string().trim().max(2000).optional(),
  selection: choiceSchema.optional(),
});

export async function saveAgentSettings(owner: string, { key, preferences, selection, credit }: z.infer<typeof settingsSchema>) {
  if (key !== undefined && managedKey(owner)) throw new AgentError("This account’s key is managed on the server.", 409);
  if (key) await verifyOpenAIKey(key, (selection ?? (await agentView(owner)).selection).model);
  const result = await pool.query<State>(`
    INSERT INTO ledger_assistant (owner,credential,preferences,selection,credit) VALUES ($1,$2,coalesce($3,''),$5,$6)
    ON CONFLICT (owner) DO UPDATE SET
      credential=CASE WHEN $4 THEN excluded.credential ELSE ledger_assistant.credential END,
      preferences=coalesce($3,ledger_assistant.preferences),
      selection=coalesce(excluded.selection,ledger_assistant.selection),
      credit=CASE WHEN $7 THEN excluded.credit ELSE ledger_assistant.credit END,
      spent=CASE WHEN $7 THEN 0 ELSE ledger_assistant.spent END,
      partial=CASE WHEN $7 THEN false ELSE ledger_assistant.partial END
    WHERE ledger_assistant.leased_until <= now()
    RETURNING ${stateColumns}
  `, [owner, key ? seal(owner, key) : null, preferences ?? null, key !== undefined, selection ?? null,
    credit ? { ...credit, recorded: new Date().toISOString() } : null, Boolean(credit) || key !== undefined]);
  if (!result.rows[0]) throw new AgentError("Wait for the current reply before changing settings.", 409);
  return stateView(owner, result.rows[0]);
}

export async function clearAgentHistory(owner: string) {
  const result = await pool.query<State>(`
    UPDATE ledger_assistant SET messages='[]',draft=NULL
    WHERE owner=$1 AND leased_until<=now()
    RETURNING ${stateColumns}
  `, [owner]);
  if (result.rows[0]) return stateView(owner, result.rows[0]);
  if (await pool.query("SELECT 1 FROM ledger_assistant WHERE owner=$1", [owner]).then(result => result.rowCount)) {
    throw new AgentError("Wait for the current reply before clearing this chat.", 409);
  }
  return stateView(owner);
}

export async function sendAgentMessage(owner: string, text: string, file?: File, progress: AgentProgress = () => {}, cancel?: AbortSignal, expected?: ModelChoice) {
  const token = randomUUID();
  const serverKey = managedKey(owner);
  if (serverKey) {
    await pool.query("INSERT INTO ledger_assistant (owner) VALUES ($1) ON CONFLICT DO NOTHING", [owner]);
  }
  const claimed = await pool.query<State>(`
    UPDATE ledger_assistant SET lease=$2,leased_until=now()+interval '2 minutes'
    WHERE owner=$1 AND ($3 OR credential IS NOT NULL) AND leased_until<=now()
    RETURNING ${stateColumns}
  `, [owner, token, Boolean(serverKey)]);
  const state = claimed.rows[0];
  if (!state) {
    if (await agentConfigured(owner)) throw new AgentError("The agent is already working on a message.", 409);
    throw new AgentError("Connect your OpenAI key in Agent settings first.", 422);
  }

  const selection = state.selection ?? defaultChoice(Boolean(serverKey));
  const cost = newCost(selection.model);
  try {
    if (expected && !isDeepStrictEqual(expected, selection)) {
      throw new AgentError("Your model or reasoning changed elsewhere. Reload the chat before sending.", 409);
    }
    const timeout = AbortSignal.timeout(95000);
    const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
    const { message, answer, draft } = await runAgent({
      selection, cost,
      owner, key: serverKey ?? unseal(owner, state.credential!), preferences: state.preferences, messages: state.messages,
      ownerInstructions: serverKey ? process.env.SADDLEBAG_AGENT_INSTRUCTIONS : undefined,
      previousDraft: state.draft, text, file, progress, signal,
    });
    if (signal.aborted) throw new AgentError("This reply was interrupted. Try again.", 502);
    const messages = [...state.messages, message, { role: "assistant", text: answer, cost }].slice(-maxMessages);
    const result = await pool.query<State>(`
      UPDATE ledger_assistant SET messages=$3,draft=$4,lease=NULL,leased_until='-infinity',
        spent=spent+$5, partial=partial OR $6
      WHERE owner=$1 AND lease=$2
      RETURNING ${stateColumns}
    `, [owner, token, JSON.stringify(messages), draft, cost.usd, cost.partial]);
    if (!result.rows[0]) throw new AgentError("This reply expired. Try again.", 409);
    return stateView(owner, result.rows[0]);
  } catch (error) {
    // Earlier rounds can be billed even if a later request fails or the user stops the reply.
    await pool.query(`
      UPDATE ledger_assistant SET lease=NULL,leased_until='-infinity',spent=spent+$3,partial=partial OR $4
      WHERE owner=$1 AND lease=$2
    `, [owner, token, cost.usd, cost.partial || Boolean(cancel?.aborted)]);
    throw error;
  }
}

export function resolveAgentDraft(owner: string, id: string, approve: boolean) {
  return inTransaction(async connection => {
    const result = await connection.query<State>(`
      SELECT ${stateColumns},leased_until>now() AS busy
      FROM ledger_assistant WHERE owner=$1 FOR UPDATE
    `, [owner]);
    const state = result.rows[0];
    if (state?.busy) throw new AgentError("Wait for the current reply before reviewing ledger changes.", 409);
    const draft = state?.draft;
    if (!draft || draft.id !== id) throw new AgentError("This proposal is no longer available. Reload the chat.", 409);
    if (draft.status !== "pending") return stateView(owner, state);
    if (approve) {
      await lockLedger(owner, connection);
      if (ledgerFingerprint(await ledger(owner, connection)) !== draft.fingerprint) {
        throw new AgentError("The ledger changed after this proposal. Ask the agent to check again.", 409);
      }
      const savedIds: string[] = [];
      for (const change of draft.changes) {
        if ("id" in change) {
          if (!await replaceEntry(owner, change.id, change.before, change.after, connection)) {
            throw new AgentError("An entry changed after this proposal. Ask the agent to check again.", 409);
          }
          savedIds.push(change.id);
        } else savedIds.push(await addEntry(owner, change.after, undefined, connection));
      }
      const saved = new Map((await ledger(owner, connection)).map(record => [record.id, record.entry]));
      if (draft.changes.some((change, index) => !isDeepStrictEqual(saved.get(savedIds[index]), change.after))) {
        throw new AgentError("Couldn’t verify all entries. The ledger changes were rolled back.", 409);
      }
    }

    draft.status = approve ? "saved" : "discarded";
    const event: ChatMessage = {
      role: "status",
      text: approve ? `Saved ${draft.changes.length} ledger ${draft.changes.length === 1 ? "change" : "changes"}.` : "Discarded the proposed ledger changes.",
    };
    state.messages = [...state.messages, event].slice(-maxMessages);
    await connection.query("UPDATE ledger_assistant SET messages=$2,draft=$3 WHERE owner=$1", [owner, JSON.stringify(state.messages), draft]);
    return stateView(owner, state);
  });
}
