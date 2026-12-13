import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { entry, summarize, transaction } from "./ledger.ts";
import type { Entry, EntryRecord } from "./ledger.ts";

const account = z.string().trim().min(1).max(180);
export const draftSchema = z.object({
  actions: z.array(z.discriminatedUnion("action", [
    z.object({ action: z.literal("add"), entry }),
    z.object({ action: z.literal("edit_transaction"), id: z.uuid(), updated: transaction }),
    z.object({ action: z.literal("settle_income"), id: z.uuid(), date: z.iso.date(), account, note: z.string().max(2000).optional() }),
    z.object({
      action: z.literal("reconcile"), date: z.iso.date(), account, currency: z.enum(["USD", "SYP"]),
      countedAmount: z.number().min(0).max(1e12), estimated: z.boolean().optional(), adjustmentId: z.uuid().optional(),
    }),
  ])).min(1).max(8),
});

export type DraftChange = { id: string; before: Entry; after: Entry } | { after: Entry };
export type Draft = {
  id: string;
  fingerprint: string;
  changes: DraftChange[];
  status: "pending" | "saved" | "discarded";
};

export function ledgerFingerprint(records: EntryRecord[]) {
  return createHash("sha256").update(JSON.stringify(records)).digest("hex");
}

export function prepareDraft(records: EntryRecord[], { actions }: z.infer<typeof draftSchema>): Draft {
  const projected = new Map(records.map(record => [record.id, record]));
  const changes: DraftChange[] = [];
  const changed = new Set<string>();

  function add(after: Entry) {
    if ([...projected.values()].some(record => JSON.stringify(record.entry) === JSON.stringify(after))) {
      throw new Error("An identical ledger entry already exists. Review the existing record.");
    }
    const id = randomUUID();
    projected.set(id, { id, entry: after });
    changes.push({ after });
  }

  function replace(id: string, before: Entry, after: Entry) {
    if (changed.has(id)) throw new Error("Each existing ledger entry can be changed once per proposal.");
    changed.add(id);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    projected.set(id, { id, entry: after });
    changes.push({ id, before, after });
  }

  for (const action of actions) {
    if (action.action === "add") {
      add(action.entry);
    } else if (action.action === "edit_transaction") {
      const previous = projected.get(action.id)?.entry;
      if (previous?.kind !== "transaction") throw new Error("Transaction not found.");
      replace(action.id, previous, action.updated);
    } else if (action.action === "settle_income") {
      const previous = projected.get(action.id)?.entry;
      if (previous?.kind !== "pendingIncome") throw new Error("Pending income not found.");
      const updated = transaction.parse({
        ...previous, kind: "transaction", date: action.date, account: action.account, category: "Income",
        note: action.note ?? previous.note,
      });
      replace(action.id, previous, updated);
    }
  }

  const reconciled = new Set<string>();
  for (const action of actions) {
    if (action.action !== "reconcile") continue;
    const { adjustmentId, account, currency, date, countedAmount } = action;
    const key = JSON.stringify([account, currency]);
    if (reconciled.has(key)) throw new Error("Reconcile each account and currency once per proposal.");
    reconciled.add(key);
    const previous = adjustmentId ? projected.get(adjustmentId)?.entry : undefined;
    if (adjustmentId && (previous?.kind !== "transaction" || previous.category !== "Adjustment" ||
      previous.account !== account || previous.currency !== currency || previous.date !== date)) {
      throw new Error("Choose an existing adjustment for that account, currency and date.");
    }
    const atCount = [...projected.values()].filter(record =>
      record.id !== adjustmentId && record.entry.kind === "transaction" && record.entry.date <= date);
    const { book } = summarize(atCount);
    const total = book.find(item => item.account === account && item.currency === currency);
    const amount = Math.round((countedAmount - (total?.amount ?? 0)) * 100) / 100;
    if (!amount) {
      if (adjustmentId) throw new Error("No adjustment is needed. Remove the old adjustment from Transactions if appropriate.");
      continue;
    }
    const adjustment = transaction.safeParse({
      ...previous, kind: "transaction", date, account, currency, category: "Adjustment",
      description: previous?.kind === "transaction" ? previous.description : "Balance reconciliation",
      amount, amountEstimated: action.estimated || total?.includesEstimate ? true : undefined,
      note: "Reconciled to " + countedAmount + " " + currency + " on " + date + ".",
    });
    if (!adjustment.success) throw new Error("The reconciliation amount is outside the ledger limits.");
    if (adjustmentId && previous) replace(adjustmentId, previous, adjustment.data);
    else add(adjustment.data);
  }

  if (!changes.length) throw new Error("The ledger already matches this proposal.");
  return { id: randomUUID(), fingerprint: ledgerFingerprint(records), changes, status: "pending" };
}
