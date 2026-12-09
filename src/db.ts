import pg from "pg";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { archive, entry, summarize } from "./ledger.ts";
import type { Archive, Entry, EntryRecord, Transaction, importData } from "./ledger.ts";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

export async function migrateLedger() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ledger_entry (
      id uuid PRIMARY KEY,
      owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      import_key text,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (owner, import_key)
    );
    CREATE INDEX IF NOT EXISTS ledger_entry_owner ON ledger_entry(owner, created_at DESC);
    CREATE TABLE IF NOT EXISTS ledger_archive (
      owner text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      workbook text NOT NULL,
      tab text NOT NULL,
      data jsonb NOT NULL,
      PRIMARY KEY (owner, workbook, tab)
    );
    CREATE TABLE IF NOT EXISTS telegram_link (
      owner text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
      chat_id text UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_code (
      owner text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
      digest text UNIQUE NOT NULL,
      expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_updates (
      update_id bigint PRIMARY KEY,
      happened_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS usd_syp_cache (
      singleton boolean PRIMARY KEY CHECK (singleton),
      next_fetch_at timestamptz NOT NULL,
      quote jsonb
    );
  `);
}

const record = z.object({ id: z.uuid(), data: entry });
export async function ledger(owner: string): Promise<EntryRecord[]> {
  const result = await pool.query("SELECT id, data FROM ledger_entry WHERE owner=$1 ORDER BY created_at DESC, id", [owner]);
  return result.rows.map(value => {
    const { id, data } = record.parse(value);
    return { id, entry: data };
  });
}

export async function dashboard(owner: string) {
  const entries = await ledger(owner);
  return { entries, ...summarize(entries) };
}

export async function addEntry(owner: string, value: Entry, importKey?: string) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO ledger_entry (id, owner, data, import_key) VALUES ($1,$2,$3,$4) ON CONFLICT (owner, import_key) DO NOTHING",
    [id, owner, value, importKey],
  );
  return id;
}

export async function settleIncome(owner: string, id: string, date: string, account: string) {
  const result = await pool.query(`
    UPDATE ledger_entry
    SET data = (data - 'period') || jsonb_build_object(
      'kind', 'transaction', 'date', $3::text, 'account', $4::text, 'category', 'Income'
    )
    WHERE owner=$1 AND id=$2 AND data->>'kind'='pendingIncome'
  `, [owner, id, date, account]);
  return result.rowCount === 1;
}

export async function editTransaction(owner: string, id: string, previous: Transaction, updated: Transaction) {
  const result = await pool.query(
    "UPDATE ledger_entry SET data=$4 WHERE owner=$1 AND id=$2 AND data=$3::jsonb",
    [owner, id, previous, updated],
  );
  return result.rowCount === 1;
}

export async function deleteEntry(owner: string, id: string) {
  return (await pool.query("DELETE FROM ledger_entry WHERE owner=$1 AND id=$2", [owner, id])).rowCount === 1;
}

export async function archives(owner: string): Promise<Archive[]> {
  const result = await pool.query("SELECT workbook, tab, data AS rows FROM ledger_archive WHERE owner=$1 ORDER BY workbook, tab", [owner]);
  return result.rows.map(value => archive.parse(value));
}

export async function storeImport(owner: string, value: z.infer<typeof importData>) {
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    for (const item of value.entries) {
      await connection.query(
        "INSERT INTO ledger_entry (id,owner,import_key,data) VALUES ($1,$2,$3,$4) ON CONFLICT (owner,import_key) DO NOTHING",
        [randomUUID(), owner, item.key, item.entry],
      );
    }
    for (const sheet of value.archives) {
      await connection.query(
        "INSERT INTO ledger_archive (owner,workbook,tab,data) VALUES ($1,$2,$3,$4) ON CONFLICT (owner,workbook,tab) DO UPDATE SET data=excluded.data",
        [owner, sheet.workbook, sheet.tab, JSON.stringify(sheet.rows)],
      );
    }
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}
