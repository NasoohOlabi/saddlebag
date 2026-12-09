# خرج · Saddlebag

An installable personal ledger with USD and new Syrian pound accounts, balance counts, income, expenses, and gold lots. Every account gets a private ledger and a JSON export.

## Run locally

Use Node.js 24 and PostgreSQL. Copy the example environment file, set an application secret of at least 32 characters, and point the database URL to a database the service can migrate.

~~~sh
npm ci
npm run build
node --env-file=.env src/server.ts
npm run verify -- http://localhost:8080
~~~

The verification creates two synthetic accounts and runs browser-API and MCP requests. Use a disposable database for this check.

The exchange-rate cache check runs with node scripts/verify-exchange.mjs against a disposable local PostgreSQL database whose name ends in _check. It simulates the market feed and checks that concurrent readers and failed refreshes share the same request limit.

## Deploy

The Dockerfile builds the PWA and serves it from a non-root Node container. On Railway, attach PostgreSQL on the private network, set DATABASE_URL, APP_URL and AUTH_SECRET, and use /health for the service check. The app creates its schema on startup.

Use a canonical HTTPS origin in production. Registrations are open by default. Accounts use password authentication with optional authenticator codes. Email serves as a login identifier. Configure an email delivery integration before offering self-service account recovery.

## Connections

- **Telegram.** Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and TELEGRAM_BOT_NAME for a dedicated BotFather bot. Run node scripts/telegram-webhook.mjs register with the same environment. Link a private chat from Connections. Use /balance, /gold, or /help. To enter a transaction, use a command such as **/expense 12.50 USD cash Groceries** or **/income 100 USD shamcash Freelance**. Telegram receives the messages and replies in that chat.
- **MCP.** Add the app’s /mcp URL to an OAuth-capable Streamable HTTP client. Sign in and approve access to balances, transactions, and gold positions. MCP access is read-only. The short-lived access token is bound to the MCP endpoint and its originating account. Use the client’s disconnect action or the app’s connection settings to remove access.

## Ledger rules

Cash and accounts shows the ledger balance and the last dated count for each account side by side. The ledger balance follows the recorded transactions. Record a fresh count when you check what is on hand. Old SYP is converted to new SYP at 100:1 for totals, while original amounts stay in the transaction history. A pending payment becomes income once its receipt date and receiving account are entered.

Transactions can use an exact date, an approximate date, or a posting date when the payment date is unknown. Estimated amounts are marked in Transactions and in any ledger balance that includes them. Edit the existing transaction when you confirm the details. Transaction date filters use the date shown in the ledger.

Cash flow shows six months of money in and money out and breaks down the ending month’s money out by account. It uses signed income and expense entries and the dates shown in Transactions. Choose USD or new SYP. Old SYP is converted at 100:1, and totals with estimated amounts are marked with ≈.

The dashboard converter and the MCP exchange-rate tool share SP Today’s General USD/new SYP buy and sell quotes. The server fetches the public page on demand, at most once every 12 hours across accounts and service replicas. PostgreSQL keeps the last valid quote, even when a refresh fails. The date shown is when خرج fetched the quote. Conversions are estimates.

Gold valuation uses the latest dated dealer buyback quote saved for the lot’s karat. The app multiplies weight by the USD price per gram and subtracts the documented USD purchase cost. Missing purchase dates or costs stay unknown. Resale values are estimates. Update the quote when you obtain a newer one.

## Private import

An operator can provision a new account and import a private file over a trusted database connection with node scripts/provision.ts INPUT OUTPUT. The input is a JSON object with email, name, and data. Its data contains entries (each with a stable key and an entry conforming to src/ledger.ts) and archives (each with workbook, tab, and rows). Provision while public sign-up is closed if the email must be reserved. The command creates a single-use setup link in the output file. After the password is saved, the sign-in form shows the account email. Keep both files out of the source tree and share the setup link privately.
