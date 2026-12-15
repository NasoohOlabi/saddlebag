import pg from "pg";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { archive, entry, goldQuote, summarize } from "./ledger.ts";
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
    CREATE TABLE IF NOT EXISTS gold_price_cache (
      singleton boolean PRIMARY KEY CHECK (singleton),
      next_fetch_at timestamptz NOT NULL,
      quotes jsonb NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS usd_syp_archive_cache (
      day date PRIMARY KEY,
      retry_after timestamptz NOT NULL,
      quote jsonb
    );
    CREATE TABLE IF NOT EXISTS ledger_assistant (
      owner text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
      credential text,
      preferences text NOT NULL DEFAULT '',
      messages jsonb NOT NULL DEFAULT '[]',
      draft jsonb,
      lease uuid,
      leased_until timestamptz NOT NULL DEFAULT '-infinity'
    );
    ALTER TABLE ledger_assistant ADD COLUMN IF NOT EXISTS selection jsonb;
    ALTER TABLE ledger_assistant
      ADD COLUMN IF NOT EXISTS credit jsonb,
      ADD COLUMN IF NOT EXISTS spent numeric(20,10) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS partial boolean NOT NULL DEFAULT false;
  `);
}

const record = z.object({ id: z.uuid(), data: entry });
export async function ledger(owner: string, database: Pick<PoolClient, "query"> = pool): Promise<EntryRecord[]> {
  const result = await database.query("SELECT id, data FROM ledger_entry WHERE owner=$1 ORDER BY created_at DESC, id", [owner]);
  return result.rows.map(value => {
    const { id, data } = record.parse(value);
    return { id, entry: data };
  });
}

export async function dashboard(owner: string) {
  const entries = await ledger(owner);
  if (!entries.some(record => record.entry.kind === "gold")) return { entries, ...summarize(entries) };
  const result = await pool.query("SELECT quotes FROM gold_price_cache WHERE singleton");
  const quotes = goldQuote.array().parse(result.rows[0]?.quotes ?? []);
  return { entries, ...summarize(entries, quotes) };
}

export async function inTransaction<T>(work: (connection: PoolClient) => Promise<T>): Promise<T> {
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const result = await work(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

export async function lockLedger(owner: string, connection: PoolClient) {
  await connection.query("SELECT pg_advisory_xact_lock(17176, hashtext($1))", [owner]);
}

function writeLedger<T>(owner: string, work: (connection: PoolClient) => Promise<T>) {
  return inTransaction(async connection => {
    await lockLedger(owner, connection);
    return work(connection);
  });
}

export async function addEntry(owner: string, value: Entry, importKey?: string, connection?: PoolClient): Promise<string> {
  if (!connection) return writeLedger(owner, database => addEntry(owner, value, importKey, database));
  const id = randomUUID();
  await connection.query(
    "INSERT INTO ledger_entry (id, owner, data, import_key) VALUES ($1,$2,$3,$4) ON CONFLICT (owner, import_key) DO NOTHING",
    [id, owner, value, importKey],
  );
  return id;
}

export async function settleIncome(owner: string, id: string, date: string, account: string) {
  return writeLedger(owner, async connection => {
    const result = await connection.query(`
    UPDATE ledger_entry
    SET data = (data - 'period') || jsonb_build_object(
      'kind', 'transaction', 'date', $3::text, 'account', $4::text, 'category', 'Income'
    )
    WHERE owner=$1 AND id=$2 AND data->>'kind'='pendingIncome'
  `, [owner, id, date, account]);
    return result.rowCount === 1;
  });
}

export async function replaceEntry(owner: string, id: string, previous: Entry, updated: Entry, connection: PoolClient) {
  const result = await connection.query(
    "UPDATE ledger_entry SET data=$4 WHERE owner=$1 AND id=$2 AND data=$3::jsonb",
    [owner, id, previous, updated],
  );
  return result.rowCount === 1;
}

export function editTransaction(owner: string, id: string, previous: Transaction, updated: Transaction) {
  return writeLedger(owner, connection => replaceEntry(owner, id, previous, updated, connection));
}

export async function deleteEntry(owner: string, id: string) {
  return writeLedger(owner, async connection =>
    (await connection.query("DELETE FROM ledger_entry WHERE owner=$1 AND id=$2", [owner, id])).rowCount === 1);
}

export async function archives(owner: string): Promise<Archive[]> {
  const result = await pool.query("SELECT workbook, tab, data AS rows FROM ledger_archive WHERE owner=$1 ORDER BY workbook, tab", [owner]);
  return result.rows.map(value => archive.parse(value));
}

export async function storeImport(owner: string, value: z.infer<typeof importData>) {
  await writeLedger(owner, async connection => {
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
  });
}
