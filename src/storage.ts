import { randomUUID } from "expo-crypto";
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import type { Backup } from "./backup.ts";
import { advance } from "./recurring.ts";
import { archive, entry, type Entry } from "./ledger.ts";

let database: Promise<SQLiteDatabase> | undefined;

function open() {
  database ??= (async () => {
    const db = await openDatabaseAsync("saddlebag.db");
    try {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS scratch (id TEXT PRIMARY KEY, data TEXT NOT NULL, posted INTEGER NOT NULL DEFAULT 0);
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

export async function readEntries(): Promise<Backup["entries"]> {
  const db = await open();
  const entries = await db.getAllAsync<{ id: string; data: string }>("SELECT id, data FROM entries ORDER BY rowid DESC");
  return entries.map(({ id, data }) => ({ id, entry: entry.parse(JSON.parse(data)) }));
}

export type SheetInfo = { workbook: string; tab: string; rowCount: number };

export async function listSheets() {
  return (await open()).getAllAsync<SheetInfo>(
    "SELECT workbook, tab, json_array_length(data, '$.rows') AS rowCount FROM archives ORDER BY workbook, tab");
}

export async function readSheet({ workbook, tab }: SheetInfo) {
  const row = await (await open()).getFirstAsync<{ data: string }>(
    "SELECT data FROM archives WHERE workbook = ? AND tab = ?", workbook, tab);
  if (!row) throw new Error("Missing archive");
  return archive.parse(JSON.parse(row.data));
}

export async function readArchives() {
  const db = await open();
  const archives = await db.getAllAsync<{ data: string }>("SELECT data FROM archives ORDER BY workbook, tab");
  return archives.map(({ data }) => archive.parse(JSON.parse(data)));
}

export async function saveDrafts(rows: Backup["entries"]) {
  const db = await open();
  await db.withExclusiveTransactionAsync(async tx => {
    for (const row of rows) {
      const data = JSON.stringify(entry.parse(row.entry));
      await tx.runAsync("INSERT OR IGNORE INTO entries (id, data) VALUES (?, ?)", row.id, data);
      const saved = await tx.getFirstAsync<{ data: string }>("SELECT data FROM entries WHERE id=?", row.id);
      if (saved?.data !== data) throw new Error("Could not verify the saved entry.");
    }
  });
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

export async function payRecurring(id: string, value: Entry) {
  if (value.kind !== "transaction" || value.category !== "Expense" || value.amount >= 0)
    throw new Error("Expected an expense");
  await (await open()).withExclusiveTransactionAsync(async tx => {
    const row = await tx.getFirstAsync<{ data: string }>("SELECT data FROM entries WHERE id=?", id);
    const plan = row && entry.parse(JSON.parse(row.data));
    if (plan?.kind !== "recurring") throw new Error("Schedule unavailable");
    await tx.runAsync("UPDATE entries SET data=? WHERE id=?", JSON.stringify(entry.parse(advance(plan, value.date))), id);
    await tx.runAsync("INSERT INTO entries VALUES (?,?)", randomUUID(), JSON.stringify(entry.parse(value)));
  });
}

export async function deleteEntry(id: string) {
  const db = await open();
  await db.runAsync("DELETE FROM entries WHERE id = ?", id);
}

export type ScratchNote = {
  id: string; created: string; text: string; strokes: string[]; photo?: string;
  transcript?: string; draft?: Partial<import("./ledger.ts").Transaction>;
};

export async function scratchList() {
  return (await open()).getAllAsync<{ id: string; title: string; created: string; posted: number }>(
    `SELECT id, posted, json_extract(data,'$.created') AS created,
      coalesce(nullif(json_extract(data,'$.text'),''), nullif(json_extract(data,'$.transcript'),''),
      CASE WHEN json_extract(data,'$.photo') IS NULL THEN 'Handwriting' ELSE 'Image' END) AS title
      FROM scratch ORDER BY rowid DESC`);
}

export async function readScratch(id: string): Promise<ScratchNote> {
  const row = await (await open()).getFirstAsync<{ data: string }>("SELECT data FROM scratch WHERE id=?", id);
  if (!row) throw new Error("Missing scratch note");
  return JSON.parse(row.data);
}

export async function writeScratch(note: ScratchNote) {
  await (await open()).runAsync("INSERT INTO scratch(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
    note.id, JSON.stringify(note));
}

export async function removeScratch(id: string) {
  await (await open()).runAsync("DELETE FROM scratch WHERE id=?", id);
}

export async function postScratch(id: string, value: Entry) {
  await (await open()).withExclusiveTransactionAsync(async tx => {
    const result = await tx.runAsync("UPDATE scratch SET posted=1 WHERE id=? AND posted=0", id);
    if (!result.changes) throw new Error("Already posted");
    await tx.runAsync("INSERT INTO entries VALUES (?,?)", randomUUID(), JSON.stringify(entry.parse(value)));
  });
}

export async function mergeBackup(backup: Backup) {
  const db = await open();
  let added = 0;
  let imported = 0;
  await db.withExclusiveTransactionAsync(async transaction => {
    // Keep oldest-first insertion and cap each native call at 200 bound values.
    const batchSize = 100;
    for (let end = backup.entries.length; end > 0; end -= batchSize) {
      const batch = backup.entries.slice(Math.max(0, end - batchSize), end).reverse();
      const values = batch.map(() => "(?, ?)").join(", ");
      const result = await transaction.runAsync(
        `INSERT OR IGNORE INTO entries (id, data) VALUES ${values}`,
        batch.flatMap(({ id, entry }) => [id, JSON.stringify(entry)]));
      added += result.changes;
    }
    for (const sheet of backup.archives) {
      const result = await transaction.runAsync("INSERT OR IGNORE INTO archives VALUES (?, ?, ?)", sheet.workbook, sheet.tab, JSON.stringify(sheet));
      imported += result.changes;
    }
  });
  return { added, imported };
}
