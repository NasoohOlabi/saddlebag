import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { decodeBackup, encodeBackup } from "../src/backup.ts";

const db = new DatabaseSync(":memory:");

export function openDatabaseAsync() {
  return {
    execAsync: sql => db.exec(sql),
    getAllAsync: (sql, ...args) => db.prepare(sql).all(...args),
    getFirstAsync: (sql, ...args) => db.prepare(sql).get(...args),
  };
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
  const { readEntries, listSheets, readSheet, readArchives } = await import("../src/storage.ts");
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

  db.exec("UPDATE archives SET data = 'broken' WHERE workbook = 'A'");
  assert.deepEqual(await readEntries(), []);
  assert.deepEqual(await readSheet(list[1]), sheets[1]);
  await assert.rejects(readSheet(list[0]));
  await assert.rejects(readArchives());
  db.exec("DELETE FROM archives");
  await assert.rejects(readSheet(list[1]));
});
