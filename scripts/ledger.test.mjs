import assert from "node:assert/strict";
import test from "node:test";
import { decodeBackup, encodeBackup } from "../src/backup.ts";
import { cashFlowHistory, groupCashFlow } from "../src/cash-flow.ts";
import { advance, monthlyTotals, schedules } from "../src/recurring.ts";
import { summarize } from "../src/ledger.ts";
import { transactionStamp } from "../src/format.ts";

const sale = { kind: "transaction", category: "Income", account: "Cash", date: "2026-03-02",
  description: "Sale", amount: 15000, currency: "SYP_OLD", amountEstimated: true };
const lot = { kind: "gold", description: "Ring", karat: "21K", grams: 2,
  purchasedOn: null, recordedOn: "2026-03-02", costUsd: null };
const quote = { kind: "quote", date: "2026-03-02", karat: "21K", usdPerGram: 50 };
const sheet = { workbook: "Ledger", tab: "March", rows: [["Sale", 15000, null]] };

test("exact transactions use local save time and preserve it in backups", () => {
  const now = new Date(2026, 2, 2, 9, 5);
  const stamp = transactionStamp("", true, false, "", now);
  assert.deepEqual(stamp, { date: "2026-03-02", time: "09:05" });
  const backup = { entries: [{ id: "sale", entry: { ...sale, ...stamp } }], archives: [] };
  assert.deepEqual(decodeBackup(encodeBackup(backup)).entries, backup.entries);
  assert.equal(transactionStamp(sale.date, true, true, "08:40", now).time, "08:40");
  assert.equal(transactionStamp(sale.date, true, true, "", now).time, undefined);
  assert.equal(transactionStamp("2026-03-01", true, false, "", now).time, undefined);
  assert.equal(transactionStamp(sale.date, false, false, "08:40", now).time, undefined);
});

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

test("unsupported Android backups cannot fall through to spreadsheet import", () => {
  const backup = { format: "saddlebag-android", version: 2, entries: [], archives: [sheet] };
  assert.throws(() => decodeBackup(JSON.stringify(backup)), /unsupported/);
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

test("recurring budgets survive backup without affecting balances", () => {
  const plan = { kind: "recurring", description: "Service", amount: 10, currency: "USD", interval: "Monthly" };
  const entries = [plan, { ...plan, amount: 35, interval: "Annual" },
    { ...plan, currency: "SYP", interval: "30 days" }].map((entry, i) => ({ id: String(i), entry }));
  const restored = decodeBackup(encodeBackup({ entries, archives: [] })).entries;
  assert.deepEqual(restored, entries);
  assert.deepEqual(summarize(restored).book, []);
  assert.deepEqual(monthlyTotals(schedules(restored).map(row => row.entry)),
    [{ currency: "USD", amount: 12.92 }, { currency: "SYP", amount: 10 }]);
  assert.throws(() => decodeBackup(encodeBackup({ entries: [{ id: "bad", entry: { ...plan, amount: -1 } }], archives: [] })));
});

test("renewals retain month-end anchors and distinguish 30 days from monthly", () => {
  const plan = { interval: "Monthly", nextDue: "2026-01-31" };
  const feb = advance(plan, "2026-01-28");
  assert.equal(feb.lastPaid, "2026-01-28");
  assert.equal(feb.nextDue, "2026-02-28");
  assert.equal(advance(feb, "2026-03-01").nextDue, "2026-03-31");
  assert.equal(advance({ interval: "30 days" }, "2026-01-31").nextDue, "2026-03-02");
  assert.equal(advance({ interval: "Annual" }, "2024-02-29").nextDue, "2025-02-28");
});

test("forecast counts repeat renewals, keeps currencies separate and excludes stale or missing dates", async () => {
  const { recurringAnalysis } = await import("../src/recurring.ts");
  const plan = { kind: "recurring", description: "Service", amount: 10, currency: "USD", interval: "Monthly" };
  const report = recurringAnalysis([
    { ...plan, nextDue: "2027-01-31" },
    { ...plan, nextDue: "2027-03-02", interval: "Annual" },
    { ...plan, nextDue: "2027-01-30" }, plan,
    { ...plan, currency: "SYP", interval: "30 days", nextDue: "2027-01-31", amountEstimated: true },
  ], "2027-01-31");
  assert.equal(report.renewalCount, 3);
  assert.deepEqual(report.next30Days, [
    { currency: "USD", amount: 20, estimated: false },
    { currency: "SYP", amount: 10, estimated: true },
  ]);
  assert.equal(report.pastDueOnce[0].amount, 10);
  assert.equal(report.undatedCount, 1);
  assert.equal(report.annualBudget[0].amount, 370);
});
