import assert from "node:assert/strict";
import test from "node:test";
import { decodeBackup, encodeBackup } from "../src/backup.ts";
import { cashFlowHistory, groupCashFlow } from "../src/cash-flow.ts";
import { summarize } from "../src/ledger.ts";

const sale = { kind: "transaction", category: "Income", account: "Cash", date: "2026-03-02",
  description: "Sale", amount: 15000, currency: "SYP_OLD", amountEstimated: true };
const lot = { kind: "gold", description: "Ring", karat: "21K", grams: 2,
  purchasedOn: null, recordedOn: "2026-03-02", costUsd: null };
const quote = { kind: "quote", date: "2026-03-02", karat: "21K", usdPerGram: 50 };
const sheet = { workbook: "Ledger", tab: "March", rows: [["Sale", 15000, null]] };

test("web exports preserve original entries, archived sheets and cached gold prices", () => {
  const backup = decodeBackup(JSON.stringify({ ledger: { entries: [{ id: "sale", entry: sale }, { id: "lot", entry: lot }],
    gold: [{ quote }, { quote }] }, imports: [sheet] }));
  assert.equal(backup.entries.length, 3);
  assert.deepEqual(backup.entries[0], { id: "sale", entry: sale });
  assert.deepEqual(backup.archives, [sheet]);
  assert.equal(summarize(backup.entries).gold[0].valueUsd, 100);
  const { entries, archives } = decodeBackup(encodeBackup(backup));
  assert.deepEqual({ entries, archives }, backup);
});

test("spreadsheet imports retain stable keys and malformed entries are rejected", () => {
  const backup = decodeBackup(JSON.stringify({ entries: [{ key: "stable", entry: sale }], archives: [] }));
  assert.equal(backup.entries[0].id, "import:stable");
  assert.throws(() => decodeBackup(JSON.stringify({ entries: [{ key: "bad", entry: { ...sale, date: "invalid" } }], archives: [] })));
});

test("cash flow and account balances convert old SYP while retaining estimates", () => {
  const expense = { ...sale, kind: "transaction", category: "Expense", amount: -3000, amountEstimated: undefined };
  const { book } = summarize([{ id: "sale", entry: sale }, { id: "expense", entry: expense }]);
  assert.deepEqual(book, [{ account: "Cash", currency: "SYP", amount: 120, includesEstimate: true }]);
  const history = cashFlowHistory(groupCashFlow([sale, expense]).SYP, "2026-03");
  assert.equal(history.length, 6);
  assert.equal(history[0].key, "2025-10");
  const march = history.at(-1).totals;
  assert.deepEqual(march.incoming, { amount: 150, estimated: true });
  assert.deepEqual(march.accounts.get("Cash"), { amount: 30, estimated: false });
});
