import { z } from "zod";
import { dashboard, ledger, pool } from "./db.ts";
import type { Archive } from "./ledger.ts";
import { usdSypClosingRate, usdSypRate } from "./exchange-rate.ts";

function readTool<Schema extends z.ZodObject>(
  description: string, schema: Schema, read: (input: z.output<Schema>) => Promise<unknown>,
) {
  return { description, schema, run: (input: unknown) => read(schema.parse(input)) };
}

const dates = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const limit = z.number().int().min(1).max(100).default(25);

export function ledgerTools(owner: string) {
  return {
    get_balances: readTool("Read the authorized ledger’s latest counts and transaction totals by account and currency.", z.object({}), async () => {
      const { balances, book } = await dashboard(owner);
      return { balances, book };
    }),
    get_gold_positions: readTool("Read gold lots, purchase cost and dates, and estimated gain or loss at the saved dealer buyback rate.",
      z.object({}), async () => (await dashboard(owner)).gold),
    get_exchange_rate: readTool("Read the cached SP Today General USD-to-new-SYP buy and sell rates and when they were fetched.",
      z.object({}), async () => usdSypRate()),
    get_historical_exchange_rate: readTool("Read a specified past date’s SP Today General closing USD-to-new-SYP buy and sell rates. The tool returns the source and availability.",
      z.object({ date: z.iso.date() }), async ({ date }) => usdSypClosingRate(date)),
    list_transactions: readTool("Read recent transactions by ledger date, including approximate dates and amounts.",
      z.object({ ...dates, limit }), async ({ from, to, limit }) => {
        const entries = (await ledger(owner))
          .flatMap(({ entry }) => entry.kind === "transaction" && (!from || entry.date >= from) && (!to || entry.date <= to) ? [entry] : [])
          .sort((a, b) => b.date.localeCompare(a.date));
        return entries.slice(0, limit);
      }),
    search_ledger: readTool("Find ledger records with IDs, including pending income. Search descriptions, accounts, periods and notes. Use separate searches for alternate spellings.",
      z.object({
        ...dates, query: z.string().trim().max(180).optional(),
        kind: z.enum(["transaction", "pendingIncome", "balance", "gold", "quote"]).optional(),
        limit: z.number().int().min(1).max(30).default(15), offset: z.number().int().min(0).max(10000).default(0),
      }), async ({ from, to, query, kind, limit, offset }) => {
        const needle = query?.toLowerCase();
        const matches = (await ledger(owner)).filter(({ entry }) => {
          if (kind && entry.kind !== kind) return false;
          const date = "date" in entry ? entry.date : entry.kind === "gold" ? entry.purchasedOn ?? entry.recordedOn : null;
          if ((from || to) && (!date || (from && date < from) || (to && date > to))) return false;
          return !needle || [entry.note, ...("description" in entry ? [entry.description] : []),
            ...("account" in entry ? [entry.account] : []), ...("period" in entry ? [entry.period] : []),
          ].some(value => value?.toLowerCase().includes(needle));
        });
        return { records: matches.slice(offset, offset + limit), total: matches.length };
      }),
    list_imported_sheets: readTool("List the authorized account’s archived spreadsheet tabs and row counts.",
      z.object({}), async () => {
        const result = await pool.query(
          "SELECT workbook, tab, jsonb_array_length(data) AS rows FROM ledger_archive WHERE owner=$1 ORDER BY workbook, tab", [owner],
        );
        return result.rows;
      }),
    read_imported_sheet: readTool("Read a page of rows from an archived spreadsheet tab. Row numbers start at 1. Long cells may be truncated.",
      z.object({
        workbook: z.string().max(180), tab: z.string().max(180),
        start: z.number().int().min(1).max(1500).default(1), limit: z.number().int().min(1).max(15).default(10),
      }), async ({ workbook, tab, start, limit }) => {
        const result = await pool.query<{ rows: Archive["rows"]; total: number }>(`
          SELECT jsonb_array_length(data) AS total, coalesce((
            SELECT jsonb_agg(sheet_row.value ORDER BY sheet_row.ordinality)
            FROM jsonb_array_elements(data) WITH ORDINALITY AS sheet_row(value, ordinality)
            WHERE sheet_row.ordinality >= $4 AND sheet_row.ordinality < $5
          ), '[]') AS rows
          FROM ledger_archive WHERE owner=$1 AND workbook=$2 AND tab=$3
        `, [owner, workbook, tab, start, start + limit]);
        const sheet = result.rows[0];
        if (!sheet) return { error: "Imported sheet not found." };
        const rows = sheet.rows.map(row => row.map(cell =>
          typeof cell === "string" && cell.length > 200 ? cell.slice(0, 200) + "…" : cell));
        return { workbook, tab, start, rows, next: start - 1 + rows.length < sheet.total ? start + rows.length : null };
      }),
  };
}
