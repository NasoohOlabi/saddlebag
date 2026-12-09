self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>خرج</title><h1>You’re offline</h1><p>Reconnect to open your ledger.</p>",
    { headers: { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store" } },
  )));
});
