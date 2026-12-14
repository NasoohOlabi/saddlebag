import { createHandler, StartServer } from "@solidjs/start/server";

export default createHandler(() => (
  <StartServer document={({ assets, scripts }) => (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
        <meta name="theme-color" content="#103b35" />
        <meta name="description" content="A personal ledger for cash, spending and gold." />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <title>Saddlebag</title>
        {assets}
      </head>
      <body><div id="app"></div>{scripts}</body>
    </html>
  )} />
));
