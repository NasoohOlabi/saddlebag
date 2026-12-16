import { randomUUID } from "expo-crypto";
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import type { Backup } from "./backup.ts";
import { archive, entry, type Entry } from "./ledger.ts";

let database: Promise<SQLiteDatabase> | undefined;

function open() {
  database ??= (async () => {
    const db = await openDatabaseAsync("saddlebag.db");
    try {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS entries (id TEXT NOT NULL PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS archives (
          workbook TEXT NOT NULL, tab TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (workbook, tab)
        );
      `);
      return db;
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  })().catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

export async function readLedger(): Promise<Backup> {
  const db = await open();
  const entries = await db.getAllAsync<{ id: string; data: string }>("SELECT id, data FROM entries ORDER BY rowid DESC");
  const archives = await db.getAllAsync<{ data: string }>("SELECT data FROM archives ORDER BY workbook, tab");
  return {
    entries: entries.map(({ id, data }) => ({ id, entry: entry.parse(JSON.parse(data)) })),
    archives: archives.map(({ data }) => archive.parse(JSON.parse(data))),
  };
}

export async function saveEntry(value: Entry, id?: string) {
  const db = await open();
  const data = JSON.stringify(entry.parse(value));
  if (id) {
    const result = await db.runAsync("UPDATE entries SET data = ? WHERE id = ?", data, id);
    if (!result.changes) throw new Error("This entry is no longer available.");
  } else {
    await db.runAsync("INSERT INTO entries (id, data) VALUES (?, ?)", randomUUID(), data);
  }
}

export async function deleteEntry(id: string) {
  const db = await open();
  await db.runAsync("DELETE FROM entries WHERE id = ?", id);
}

export async function mergeBackup(backup: Backup) {
  const db = await open();
  let added = 0;
  let imported = 0;
  await db.withExclusiveTransactionAsync(async transaction => {
    for (const { id, entry } of backup.entries.toReversed()) {
      const result = await transaction.runAsync("INSERT OR IGNORE INTO entries (id, data) VALUES (?, ?)", id, JSON.stringify(entry));
      added += result.changes;
    }
    for (const sheet of backup.archives) {
      const result = await transaction.runAsync("INSERT OR IGNORE INTO archives VALUES (?, ?, ?)", sheet.workbook, sheet.tab, JSON.stringify(sheet));
      imported += result.changes;
    }
  });
  return { added, imported };
}
