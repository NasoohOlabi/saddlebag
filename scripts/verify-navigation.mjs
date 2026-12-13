import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, devices, webkit } from "playwright";

const origin = process.argv[2] ?? "http://127.0.0.1:55373";
if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Use a disposable local server.");

for (const [engine, device] of [[chromium, "Desktop Chrome"], [webkit, "iPhone SE"]]) {
  const browser = await engine.launch(engine === chromium ? { executablePath: process.env.SADDLEBAG_CHROME } : {});
  try {
    const page = await browser.newPage({ ...devices[device], baseURL: origin, serviceWorkers: "block" });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/exchange-rate", route => route.fulfill({ json: {
      source: "https://sp-today.com", stale: false,
      quote: { buySypPerUsd: 156, sellSypPerUsd: 156.5, fetchedAt: new Date().toISOString() },
    }}));
    await page.route("**/api/agent", route => route.fulfill({ json: {
      managed: true, connected: true, messages: [], selection: {model: "gpt-6-luna", effort: "low"}, spent: 0,
    }}));
    await page.route("**/api/agent/message", route => route.abort());
    await page.goto("/accounts");
    let reloads = 0;
    page.on("request", r => { if (r.resourceType() === "document") reloads++; });
    await page.click("#switch");
    await page.fill("input[name=name]", "Navigation test");
    await page.fill("input[name=email]", randomUUID() + "@example.org");
    await page.fill("input[name=password]", randomUUID());
    await page.click("button[type=submit]");
    await page.waitForSelector(".convert output");

    const go = async path => {
      if (device === "iPhone SE" && ["/gold", "/imports", "/settings"].includes(path)) await page.click(".tabs button");
      await page.locator('nav a[href="' + path + '"]:visible').last().click();
      await page.waitForURL(url => url.pathname === path);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path);
    };
    await page.fill(".convert input", "2");
    assert.equal(await page.textContent(".convert output"), "312.00 SYP");
    await page.click(".intro button");
    await page.fill("dialog [name=account]", "Cash USD");
    await page.fill("dialog [name=amount]", "10");
    await page.click("dialog button[type=submit]");
    await page.click('[aria-label="Count Cash USD"]');
    assert.equal(await page.inputValue("dialog [name=account]"), "Cash USD");
    await page.click("[data-close]");
    await page.click(".account-row a");
    await page.waitForSelector(".activity");
    await page.click(".intro button");
    await page.fill("dialog [name=description]", "Coffee");
    await page.fill("dialog [name=amount]", "2");
    await page.fill("dialog [name=account]", "Cash USD");
    await page.click("dialog button[type=submit]");
    await page.waitForSelector(".activity li strong");
    assert.equal(await page.inputValue(".activity select"), "Cash USD");
    await page.fill("input[type=search]", "coffee");
    await page.goBack();
    await page.waitForSelector(".account-row");
    await go("/agent");
    await page.fill("textarea", "Draft message");
    for (const path of ["/", "/transactions", "/gold", "/imports", "/settings", "/agent"]) {
      await go(path);
      if (path === "/transactions") assert.equal(await page.inputValue("input[type=search]"), "coffee");
    }
    assert.equal(await page.inputValue("textarea"), "Draft message");
    assert.deepEqual(errors, []);
    assert.equal(reloads, 0);
    console.log(device, "passed navigation, history, saves and draft retention with no document reloads.");
  } finally { await browser.close(); }
}
