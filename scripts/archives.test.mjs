import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { decodeBackup, encodeBackup } from "../src/backup.ts";

const db = new DatabaseSync(":memory:");

export function openDatabaseAsync() {
  const api = {
    execAsync: sql => db.exec(sql),
    getAllAsync: (sql, ...args) => db.prepare(sql).all(...args),
    getFirstAsync: (sql, ...args) => db.prepare(sql).get(...args),
    runAsync: (sql, ...params) => {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      return db.prepare(sql).run(...flat);
    },
    withExclusiveTransactionAsync: async fn => {
      db.exec("BEGIN");
      try {
        await fn(api);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return api;
}

test("opening entries skips archives, viewing reads one sheet and exporting includes every sheet", async t => {
  t.after(() => db.close());
  // Run storage's real SQL in Node without loading Expo's native modules.
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "expo-crypto") return next("node:crypto", context);
      if (name === "expo-sqlite") return { shortCircuit: true, url: import.meta.url };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { readEntries, listSheets, readSheet, readArchives, saveDrafts, mergeBackup } = await import("../src/storage.ts");
  assert.deepEqual(await readEntries(), []);
  const sheets = [
    { workbook: "A", tab: "Editor's sheet", rows: [] },
    { workbook: "B", tab: "Editor's sheet", rows: [["A", 2, null], [true]] },
  ];
  const insert = db.prepare("INSERT INTO archives VALUES (?, ?, ?)");
  for (const sheet of sheets.toReversed()) insert.run(sheet.workbook, sheet.tab, JSON.stringify(sheet));
  const list = await listSheets();
  assert.deepEqual(list.map(row => ({ ...row })), sheets.map(({ workbook, tab, rows }) =>
    ({ workbook, tab, rowCount: rows.length })));
  assert.deepEqual(await readSheet(list[1]), sheets[1]);
  const backup = encodeBackup({ entries: await readEntries(), archives: await readArchives() });
  assert.deepEqual(decodeBackup(backup).archives, sheets);

  // Batch draft commit is idempotent on retry and atomic on failure.
  const drafts = [
    { id: "d1", entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "2026-12-21", description: "meat", amount: -435, currency: "SYP" } },
    { id: "d2", entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "2026-12-21", description: "cheeses", amount: -160, currency: "SYP" } },
    { id: "d3", entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "2026-12-21", description: "vegetables", amount: -105, currency: "SYP" } },
  ];
  await saveDrafts(drafts);
  await saveDrafts(drafts);
  assert.equal((await readEntries()).length, 3);
  await assert.rejects(saveDrafts([
    { id: "d4", entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "2026-12-21", description: "bread", amount: -25, currency: "SYP" } },
    { id: "d5", entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "bad-date", description: "bad", amount: -10, currency: "SYP" } },
  ]));
  assert.equal((await readEntries()).length, 3);

  // Batched backup merge handles >100 entries in oldest-first order and skips duplicates.
  const bulk = Array.from({ length: 105 }, (_, i) => ({
    id: `bulk-${i}`,
    entry: { kind: "transaction", category: "Expense", account: "Cash SYP", date: "2026-12-20", description: `Item ${i}`, amount: -(i + 1), currency: "SYP" },
  }));
  const merged = await mergeBackup({ entries: bulk, archives: [] });
  assert.equal(merged.added, 105);
  assert.equal((await mergeBackup({ entries: bulk, archives: [] })).added, 0);
  const all = await readEntries();
  assert.equal(all.length, 108);
  assert.equal(all[0].id, "bulk-0");
  assert.equal(all[104].id, "bulk-104");

  db.exec("UPDATE archives SET data = 'broken' WHERE workbook = 'A'");
  assert.equal((await readEntries()).length, 108);
  assert.deepEqual(await readSheet(list[1]), sheets[1]);
  await assert.rejects(readSheet(list[0]));
  await assert.rejects(readArchives());
  db.exec("DELETE FROM archives");
  await assert.rejects(readSheet(list[1]));
});
