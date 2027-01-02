import assert from "node:assert/strict";
import test from "node:test";
import { reconcile } from "../src/reconcile.ts";

const date = "2026-03-02";
const yesterday = "2026-03-01";
const tomorrow = "2026-03-03";
const cash = { account: "Cash", currency: "USD", date };
const tx = (id, amount, fields) => ({ id, entry: { ...cash, kind: "transaction",
  category: "Other", description: id, amount, ...fields } });
const count = (id, amount, fields) => ({ id, entry: { ...cash, kind: "balance", amount, ...fields } });

test("latest saved transaction respects date and time independently of count cutoff", () => {
  const latest = tx("latest", -3, { time: "15:00" });
  const result = reconcile([latest, tx("earlier", 5, { time: "12:00" }), tx("future", 9, { date: tomorrow }),
    count("old", 6, { date: yesterday })], [tx("draft", 8, { time: "16:00" })], date, date);
  assert.deepEqual(result, { last: latest.entry, rows: [] });
});

test("latest draft count wins ties and signed amounts include older history exactly once", () => {
  const opening = tx("opening", 100, { date: yesterday, category: "Opening balance" });
  const records = [opening, tx("paid", -10), count("saved", 80), count("future", 2, { date: tomorrow })];
  const drafts = [opening, count("first", 75), count("second", 70), tx("expense", -7.1, { amountEstimated: true }),
    tx("refund", 0.2), tx("later", 3, { date: tomorrow })];
  assert.deepEqual(reconcile(records, drafts, date, date).rows,
    [{ ...cash, count: 70, book: 90, pending: -6.9, gap: 13.1, estimated: true }]);
});

test("each count has its own cutoff and old SYP is converted before summing", () => {
  const syp = { currency: "SYP", date: yesterday };
  const old = { ...syp, currency: "SYP_OLD" };
  const records = [count("old", 2000, old), tx("income", 1500, { ...old, amountEstimated: true }),
    tx("later", 10, { currency: "SYP" }), count("usd", 0.3), tx("a", 0.1), tx("b", 0.2)];
  assert.deepEqual(reconcile(records, [tx("transfer", 2, syp)], date).rows, [
    { ...cash, ...syp, count: 20, book: 15, pending: 2, gap: -3, estimated: true },
    { ...cash, count: 0.3, book: 0.3, pending: 0, gap: 0, estimated: false },
  ]);
});

test("missing posted history stays unknown even with a pending transaction", () => {
  const records = [tx("bank", 4, { account: "Bank" }), tx("other", 5, { currency: "SYP" })];
  const drafts = [count("cash", 0), tx("pending", -3)];
  assert.deepEqual(reconcile(records, drafts, date).rows,
    [{ ...cash, count: 0, book: null, pending: -3, gap: null, estimated: false }]);
  assert.equal(reconcile([], drafts, date).last, undefined);
});

test("saving cash expenses preserves remaining gaps and discarding restores the original gaps", () => {
  const syp = { ...cash, currency: "SYP" };
  const wallet = { ...syp, account: "Wallet" };
  const records = [
    count("usd-count", 20), count("syp-count", 100, syp), count("wallet-count", 5, wallet),
    tx("usd-book", 100), tx("syp-book", 600.25, { ...syp, amountEstimated: true }),
  ];
  const expenses = [
    tx("usd-1", -10), tx("usd-2", -15), tx("usd-3", -5),
    tx("syp-1", -40, syp), tx("syp-2", -60, syp),
    tx("wallet-payment", -10, { account: wallet.account }),
  ];
  const usdRow = { ...cash, count: 20, book: 100, pending: 0, gap: 80, estimated: false };
  const sypRow = { ...syp, count: 100, book: 600.25, pending: 0, gap: 500.25, estimated: true };
  const walletRow = { ...wallet, count: 5, book: null, pending: 0, gap: null, estimated: false };

  assert.deepEqual(reconcile(records, expenses, date).rows, [
    { ...usdRow, pending: -30, gap: 50 },
    { ...sypRow, pending: -100, gap: 400.25 },
    walletRow,
  ]);
  assert.deepEqual(reconcile([...expenses, ...records], [], date).rows, [
    { ...usdRow, book: 70, gap: 50 },
    { ...sypRow, book: 500.25, gap: 400.25 },
    walletRow,
  ]);
  assert.deepEqual(reconcile(records, [], date).rows, [usdRow, sypRow, walletRow]);
});
