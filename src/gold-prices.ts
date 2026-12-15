import { pool } from "./db.ts";
import { goldQuote } from "./ledger.ts";

const source = "https://sp-today.com/en/gold/24k/usd";
const gramsPerTroyOunce = 31.1034768;
const damascusDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Damascus" });

export function parseGoldPrices(html: string, date: string) {
  const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;|\s+/g, " ").replace(/\s+/g, " ");
  const spot = /Gold Spot Price \(XAU\) 24K per Troy Ounce \$\s*([\d,]+(?:\.\d+)?)\b/.exec(text);
  if (!spot) throw new Error("Missing SP Today gold spot price");
  const usdPerGram = Number(spot[1].replaceAll(",", "")) / gramsPerTroyOunce;
  const quotes = [goldQuote.parse({ kind: "quote", date, source, karat: "24K", usdPerGram,
    note: "SP Today spot price per fine troy ounce divided by 31.1034768." })];

  const table = text.split("Other Karats (USD)")[1]?.split("View Local Syrian Prices")[0] ?? "";
  const rows = table.matchAll(/\b(18K|21K|22K) (Buy Sell|Sell Buy) \$\s*([\d.]+) \$\s*([\d.]+)/g);
  for (const [, karat, labels, first, second] of rows) {
    const [buy, sell] = labels === "Buy Sell" ? [Number(first), Number(second)] : [Number(second), Number(first)];
    if (!(buy <= sell)) throw new Error("Invalid SP Today gold spread");
    quotes.push(goldQuote.parse({ kind: "quote", date, source, karat, usdPerGram: buy,
      note: "SP Today USD buy price per gram." }));
  }
  if (new Set(quotes.map(quote => quote.karat)).size !== 4 || quotes.length !== 4) {
    throw new Error("Incomplete SP Today gold prices");
  }
  return quotes;
}

export async function refreshGoldPrices(fetchPage = fetch) {
  // Claim the retry window across replicas before making the network request.
  const claim = await pool.query(
    "INSERT INTO gold_price_cache (singleton, next_fetch_at) VALUES (true, now() + interval '1 hour') " +
    "ON CONFLICT (singleton) DO UPDATE SET next_fetch_at = excluded.next_fetch_at " +
    "WHERE gold_price_cache.next_fetch_at <= now() RETURNING singleton"
  );
  if (!claim.rowCount) return;
  const page = await fetchPage(source, {
    headers: { Accept: "text/html", "User-Agent": "Saddlebag/0.1" },
    signal: AbortSignal.timeout(10000), redirect: "error",
  });
  if (!page.ok) throw new Error("SP Today gold HTTP " + page.status);
  const quotes = parseGoldPrices(await page.text(), damascusDate.format(new Date()));
  await pool.query(
    "UPDATE gold_price_cache SET quotes=$1, next_fetch_at = " +
    "((now() AT TIME ZONE 'Asia/Damascus')::date + 1 + time '12:00') AT TIME ZONE 'Asia/Damascus' WHERE singleton",
    [JSON.stringify(quotes)],
  );
}

export function startGoldUpdates() {
  const check = () => refreshGoldPrices().catch(error => console.error("Gold refresh failed", error));
  void check();
  setInterval(check, 5 * 60_000).unref();
}
