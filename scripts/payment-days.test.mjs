import assert from "node:assert/strict";
import test from "node:test";
import { paymentDays } from "../src/payment-days.ts";

const expense = (date, fields) => ({ id: date, entry: { kind: "transaction", date,
  category: "Expense", amount: -1, currency: "USD", description: "Lunch", account: "Cash", ...fields } });

test("seven visible days cross the year boundary but only days after last count", () => {
  const result = paymentDays([expense("2026-12-30")], [], "2027-01-02", "2026-12-31");
  assert.deepEqual(result.days.map(day => day.date), ["2026-12-27", "2026-12-28", "2026-12-29",
    "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(result.days[3].status, "logged");
  assert.equal(result.missing, 2);
});

test("without last, count the latest week and prefer saved expenses over drafts", () => {
  const saved = expense("2027-01-01");
  const pending = expense("2027-01-02");
  const result = paymentDays([saved, saved, expense("2027-01-03")], [saved, pending, pending], "2027-01-02", null);
  assert.equal(result.days.length, 7);
  assert.deepEqual(result.days.slice(-2), [
    { date: saved.entry.date, status: "logged" }, { date: pending.entry.date, status: "pending" },
  ]);
  assert.equal(result.missing, 5);
});

test("only negative Expense transactions qualify in either collection", () => {
  const rows = [{ amount: 1 }, { amount: 0 }, { category: "Income" }, { category: "Transfer" },
    { kind: "balance" }].map(fields => expense("2027-01-02", fields));
  assert.equal(paymentDays(rows, rows, "2027-01-02", null).missing, 7);
});

test("pending covers the only due day, and current or future cutoffs leave nothing due", () => {
  const today = "2027-01-02";
  assert.equal(paymentDays([], [expense(today)], today, "2027-01-01").missing, 0);
  for (const last of [today, "2027-01-03"]) {
    const result = paymentDays([], [], today, last);
    assert.equal(result.missing, 0);
    assert.equal(result.days.length, 7);
    assert.equal(result.days.at(-1).date, today);
  }
});

test("long gaps include leap days and the entire period", () => {
  const result = paymentDays([], [], "2025-01-01", "2015-01-01");
  assert.equal(result.days.length, 3653);
  assert.equal(result.missing, 3653);
  assert.equal(result.days[0].date, "2015-01-02");
  assert.ok(result.days.some(day => day.date === "2024-02-29"));
  assert.throws(() => paymentDays([], [], "2025-01-01", "-100000-01-01"), RangeError);
});
