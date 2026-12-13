import assert from "node:assert/strict";

// Use a disposable local database so the test cannot reset a real cache.
const db = new URL(process.env.DATABASE_URL);
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname) && db.pathname.endsWith("_check"));

const { initialize } = await import("../src/auth.ts");
const { pool } = await import("../src/db.ts");
const { parseSpToday, parseSpTodayClosingRate, usdSypClosingRate, usdSypRate } = await import("../src/exchange-rate.ts");
const replica = await import("../src/exchange-rate.ts?replica");
const html = '<a href="/en/currency/us-dollar"><p>General<!-- --> · <!-- -->SYP (new)</p>' +
  '<p>Buy</p><p><span>123.25</span></p><p>12,325 old</p>' +
  '<p>Sell</p><p><span>123.50</span></p><p>12,350 old</p></a>';

let attempts = 0;
const page = async () => {
  attempts++;
  return new Response(html);
};
const unavailable = async () => {
  attempts++;
  return new Response(null, { status: 503 });
};

try {
  assert.throws(() => parseSpToday(html.replace("12,325", "123")));
  assert.throws(() => parseSpToday(html.replace("General", "Al-Hasakah")));
  await initialize();
  await pool.query("DELETE FROM usd_syp_cache");

  await Promise.all([usdSypRate(page), replica.usdSypRate(page), usdSypRate(page)]);
  assert.equal(attempts, 1);
  const cached = await replica.usdSypRate(page);
  assert.equal(cached.quote.buySypPerUsd, 123.25);
  assert.equal(cached.quote.sellSypPerUsd, 123.50);
  assert.equal(cached.stale, false);
  assert.equal(attempts, 1);

  await pool.query(`
    UPDATE usd_syp_cache SET next_fetch_at = now() - interval '1 second',
    quote = jsonb_set(quote, '{fetchedAt}', '"2000-01-01T00:00:00.000Z"')
  `);
  const [lastGood] = await Promise.all([usdSypRate(unavailable), replica.usdSypRate(unavailable)]);
  assert.equal(lastGood.quote.buySypPerUsd, 123.25);
  assert.equal(lastGood.stale, true);
  assert.equal(attempts, 2);
  assert.equal((await usdSypRate(page)).quote.fetchedAt, lastGood.quote.fetchedAt);
  assert.equal(attempts, 2);

  const archive = html.replace("· <!-- -->SYP", "· closing rate · SYP");
  assert.throws(() => parseSpTodayClosingRate(archive.replace("12,325", "123")));
  const day = "2024-12-07";
  await pool.query("DELETE FROM usd_syp_archive_cache");
  const closingPage = async url => {
    attempts++;
    assert.ok(url.endsWith("/archive/" + day));
    return new Response(archive);
  };
  await Promise.all([usdSypClosingRate(day, closingPage), replica.usdSypClosingRate(day, closingPage)]);
  assert.equal(attempts, 3);
  const later = await usdSypClosingRate(day, closingPage);
  assert.equal(later.quote.buySypPerUsd, 123.25);
  assert.equal(attempts, 3);
  assert.equal((await usdSypClosingRate("2024-12-06", closingPage)).quote, null);
  assert.equal(attempts, 3);
  console.info("SP Today live and archive parsers, shared cache windows, and stale fallback passed.");
} finally {
  await pool.query("DELETE FROM usd_syp_cache").catch(() => {});
  await pool.query("DELETE FROM usd_syp_archive_cache").catch(() => {});
  await pool.end();
}
