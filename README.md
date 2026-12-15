# خرج · Saddlebag

An installable personal ledger with USD and new Syrian pound accounts, balance counts, income, expenses, and gold lots. Every account gets a private ledger and a JSON export.

The frontend uses SolidStart in SPA mode. The build renders its public HTML shell once with scripts/shell.mjs. Hono serves that shell for direct links and keeps authentication, the ledger API, streaming chat and MCP on the same origin. Solid Router handles workspace navigation and browser history. The shared ledger refreshes after saves. Chat drafts and search stay in memory while switching pages and reset on a full refresh.

## Run locally

Use Node.js 24 and PostgreSQL. Copy the example environment file, set an application secret of at least 32 characters, and point the database URL to a database the service can migrate.

~~~sh
npm ci
npm run build
node --env-file=.env src/server.ts
npm run verify -- http://localhost:8080
~~~

The verification creates two synthetic accounts and runs browser-API and MCP requests. Use a disposable database for this check.

To run the agent verification with synthetic OpenAI responses, start the local server with `node --env-file=.env --import ./scripts/verify-agent.mjs src/server.ts`. Using the disposable database, run `node scripts/verify-agent.mjs http://localhost:8080`.

For navigation regression tests, install Chromium and WebKit with `npx playwright install chromium webkit`, then run `node scripts/verify-navigation.mjs http://localhost:8080` against a disposable local instance. It creates two accounts, saves entries, mocks chat and exchange rates, and checks that navigation never requests a second document after authentication.

The exchange-rate cache check runs with node scripts/verify-exchange.mjs against a disposable local PostgreSQL database whose name ends in _check. It simulates the market feed and checks that concurrent readers and failed refreshes share the same request limit.

## Deploy

The Dockerfile builds the PWA and serves it from a non-root Node container. On Railway, attach PostgreSQL on the private network, set DATABASE_URL, APP_URL and AUTH_SECRET, and use /health for the service check. The app creates its schema on startup.

Use a canonical HTTPS origin in production. Registrations are open by default. Accounts use password authentication with optional authenticator codes. Email serves as a login identifier. Configure an email delivery integration before offering self-service account recovery.

## Connections

- **Telegram.** Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and TELEGRAM_BOT_NAME for a dedicated BotFather bot. Run node scripts/telegram-webhook.mjs register with the same environment. Link a private chat from Connections. Use /balance, /gold, or /help. To enter a transaction, use a command such as **/expense 12.50 USD cash Groceries** or **/income 100 USD shamcash Freelance**. With an OpenAI key connected, use **/ask** for the agent or send a photo or voice message. Telegram agent messages share the website thread, and proposed changes open for review on the website.
- **MCP.** Add the app’s /mcp URL to an OAuth-capable Streamable HTTP client. Request `ledger:read` for balances, transactions, gold and exchange quotes. Request `ledger:read ledger:history` for full ledger search and archived sheet access. Additional history access requires consent. The OAuth MCP is read-only, and its short-lived access token is bound to the endpoint and its originating account. Disconnect the client in Connections to revoke access.

## Navigation

Overview shows ledger totals by currency, cash flow and the five latest transactions. In Transactions, search by description, date, category, amount or account. Accounts groups ledger balances and physical counts by currency. Select an account to see its transactions, use Count to prefill a count, or swap currencies in the USD/SYP converter. Gold holds purchases and quotes. Imported sheets opens the archive. Settings contains connections, security, export and sign-out. On smaller screens, use the bottom tabs and More. Each page has a direct URL, including /agent for Chat.

## Agent

For a server-managed account, set `OPENAI_API_KEY` and `OPENAI_OWNER_ID` on the web service. Use the existing account’s immutable user ID. Only that account uses the server key, including its linked Telegram chat. Set `SADDLEBAG_AGENT_INSTRUCTIONS` for private guidance specific to this account. The chat opens directly with these settings. Keep all three values outside source control.

Use the model and reasoning menus in the **Chat** composer. Choices are saved per account across web and Telegram. The managed account starts on GPT-6 Luna with Low reasoning. Other accounts start on GPT-6.2 Sol with Low reasoning. Switching from Luna with reasoning off to Sol selects Low. Each reply uses the selected model for every tool call.

Expand a reply's cost to see usage across its model requests. Estimates use [OpenAI Standard rates](https://developers.openai.com/api/docs/pricing) for reported input, cache reads and writes, output, and available audio duration. Earlier replies have no saved usage. Use **OpenAI balance** to view the actual organization balance in OpenAI Billing. The project key does not provide a supported balance lookup. Open **Usage** to enter a dated balance for a local estimate. Saddlebag subtracts tracked usage across web and Telegram, including reported rounds of interrupted turns. Clearing chat preserves this estimate. Refresh it for other apps, expired grants or changes in billing.

Other accounts can connect an OpenAI API key in Settings. The server verifies access to the selected model, encrypts the key with a key derived from AUTH_SECRET, and keeps it server-side. Rotating AUTH_SECRET requires those users to connect their keys again. A key needs Responses and model-read permissions, plus audio transcription permissions for voice messages.

Ask about salary, spending, balances, gold, archived sheets or exchange quotes. Attach or paste an image, upload audio, or record a voice message. Uploads accept JPEG, PNG, WebP and common audio formats up to 8 MB per message. OpenAI receives the input and ledger data requested by the model. The Responses calls use `store: false`. Saddlebag retains a rolling transcript and any voice transcription. Original attachments are discarded after processing. Use the trash icon to clear the conversation. Agent settings let you set standing preferences when available.

Saddlebag validates drafts against the ledger model. Review the entries and choose **Save to ledger** to apply a batch. If another transaction changes the ledger first, ask the agent to check again. Salary settlement, edits and reconciliation use the existing records. Balance reconciliation calculates the difference using transactions through the count date.

## Ledger rules

Cash and accounts shows the ledger balance and the last dated count for each account side by side. The ledger balance follows the recorded transactions. Record a fresh count when you check what is on hand. Old SYP is converted to new SYP at 100:1 for totals, while original amounts stay in the transaction history. A pending payment becomes income once its receipt date and receiving account are entered.

Transactions can use an exact date, an approximate date, or a posting date when the payment date is unknown. Estimated amounts are marked in Transactions and in any ledger balance that includes them. Edit the existing transaction when you confirm the details. Transaction date filters use the date shown in the ledger.

Cash flow shows six months of money in and money out and breaks down the ending month’s money out by account. It uses signed income and expense entries and the dates shown in Transactions. Choose USD or new SYP. Old SYP is converted at 100:1, and totals with estimated amounts are marked with ≈.

The dashboard converter and the MCP exchange-rate tool share SP Today’s General USD/new SYP buy and sell quotes. The server fetches the public page on demand, at most once every 12 hours across accounts and service replicas. PostgreSQL keeps the last valid quote, even when a refresh fails. The date shown is when خرج fetched the quote. Conversions are estimates.

The agent and MCP can also look up a past trading day’s closing quote. Valid archive quotes are cached, and failed lookups are retried at most once a day per date.

Gold prices refresh from [SP Today](https://sp-today.com/en/gold/24k/usd) on first startup and daily around noon in Damascus. The server checks every five minutes, catches up after downtime and retries hourly after failures while keeping the last valid prices. It uses the 24K spot price divided by 31.1034768 grams per troy ounce and the USD buy price per gram for 21K, 22K and 18K.

The latest quote for each karat determines estimated resale value. A manual quote takes priority on the same date. Automatic prices are shared across accounts and stored separately from personal entries. Gain or loss uses documented USD purchase costs. Missing purchase dates and costs stay unknown.

## Private import

An operator can provision a new account and import a private file over a trusted database connection with node scripts/provision.ts INPUT OUTPUT. The input is a JSON object with email, name, and data. Its data contains entries (each with a stable key and an entry conforming to src/ledger.ts) and archives (each with workbook, tab, and rows). Provision while public sign-up is closed if the email must be reserved. The command creates a single-use setup link in the output file. After the password is saved, the sign-in form shows the account email. Keep both files out of the source tree and share the setup link privately.
