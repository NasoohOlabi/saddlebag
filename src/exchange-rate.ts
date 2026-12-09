import { z } from "zod";
import { pool } from "./db.ts";

const source = "https://sp-today.com/en";
const refreshHours = 12;
const quoteSchema = z.object({
  buySypPerUsd: z.number().positive().max(10_000),
  sellSypPerUsd: z.number().positive().max(10_000),
  fetchedAt: z.iso.datetime(),
}).refine(quote => quote.buySypPerUsd <= quote.sellSypPerUsd);

type Quote = z.infer<typeof quoteSchema>;
export type ExchangeRate = { source: string; quote: Quote | null; stale: boolean };
type CacheRow = { next_fetch_at: Date; quote: unknown };

export function parseSpToday(html: string) {
  const usdLinks = html.matchAll(/<a\b[^>]*\bhref=["']\/en\/currency\/us-dollar["'][^>]*>([\s\S]*?)<\/a>/gi);
  for (const [, card] of usdLinks) {
    const text = card.replace(/<[^>]*>/g, " ").replace(/&middot;|&#183;/g, "·").replace(/\s+/g, " ");
    const match = /General\s*·\s*SYP \(new\)\s+Buy\s+([\d,.]+)\s+([\d,]+)\s+old\s+Sell\s+([\d,.]+)\s+([\d,]+)\s+old\b/i.exec(text);
    if (!match) continue;

    const [, buy, oldBuy, sell, oldSell] = match.map(value => value.replaceAll(",", ""));
    const buySypPerUsd = Number(buy);
    const sellSypPerUsd = Number(sell);
    if (Math.round(buySypPerUsd * 100) === Number(oldBuy) && Math.round(sellSypPerUsd * 100) === Number(oldSell)) {
      return quoteSchema.parse({ buySypPerUsd, sellSypPerUsd, fetchedAt: new Date().toISOString() });
    }
  }
  throw new Error("SP Today did not publish a readable new-pound USD rate");
}

async function readCache() {
  const result = await pool.query<CacheRow>("SELECT next_fetch_at, quote FROM usd_syp_cache WHERE singleton");
  return result.rows[0];
}

function view(quote: Quote | null): ExchangeRate {
  return { source, quote, stale: quote !== null && Date.now() >= Date.parse(quote.fetchedAt) + refreshHours * 3_600_000 };
}

async function refresh(previous: Quote | null, fetchPage: typeof fetch): Promise<ExchangeRate> {
  // Reserve the entire refresh window before fetching so replicas and failed requests share one budget.
  const claim = await pool.query(`
    INSERT INTO usd_syp_cache (singleton, next_fetch_at) VALUES (true, now() + $1 * interval '1 hour')
    ON CONFLICT (singleton) DO UPDATE SET next_fetch_at = excluded.next_fetch_at
    WHERE usd_syp_cache.next_fetch_at <= now()
    RETURNING singleton
  `, [refreshHours]);
  if (!claim.rowCount) return view(quoteSchema.nullable().parse((await readCache())?.quote ?? null));

  let quote: Quote;
  try {
    const page = await fetchPage(source, {
      headers: { Accept: "text/html", "User-Agent": "Saddlebag/0.1" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!page.ok) throw new Error("SP Today returned an HTTP error");
    quote = parseSpToday(await page.text());
  } catch {
    console.warn(JSON.stringify({ event: "sp_today_rate_refresh_failed" }));
    return view(previous);
  }
  await pool.query("UPDATE usd_syp_cache SET quote = $1 WHERE singleton", [quote]);
  return view(quote);
}

let refreshing: Promise<ExchangeRate> | undefined;

export async function usdSypRate(fetchPage = fetch): Promise<ExchangeRate> {
  const cached = await readCache();
  const quote = quoteSchema.nullable().parse(cached?.quote ?? null);
  if (refreshing) return quote ? view(quote) : refreshing;
  if (cached && cached.next_fetch_at.getTime() > Date.now()) return view(quote);
  refreshing = refresh(quote, fetchPage).finally(() => { refreshing = undefined; });
  return refreshing;
}
