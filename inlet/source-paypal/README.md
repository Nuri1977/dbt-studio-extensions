# Inlet source: PayPal

A **PayPal** source for [Rosetta Inlet](../core): reads transactions, balances, disputes, invoices, catalog products, billing plans and subscriptions of a PayPal business account through PayPal's REST APIs (`https://api-m.paypal.com`, or `https://api-m.sandbox.paypal.com` for the sandbox): Transaction Search v1, Disputes v1, Invoicing v2, Catalog Products v1 and Subscriptions v1.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paypal-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PayPal**, and fill in the form.

## Signing in

A client ID and secret of a REST API app, which the source swaps for an access token (OAuth 2.0 client credentials, `POST /v1/oauth2/token`) and renews when it runs out.

1. Sign in to the PayPal Developer Dashboard (developer.paypal.com) with your business account.
2. Open **Apps & Credentials**, pick **Live** (or **Sandbox**) at the top, and open your app (or **Create App**, type Merchant).
3. Copy the **Client ID** and the **Secret key**.
4. In the app's features, turn on **Transaction search** (and keep **Invoicing**, **Subscriptions** and **Disputes** on if you want those streams), then save. PayPal says a feature turned on for an app that is already in use can take up to nine hours to reach new tokens; until then the transaction search answers "not authorized".
5. In the form, pick the same **Environment** as the credentials.

A REST app cannot be limited to reading only; these are the fewest features the streams need. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | From a REST API app in the PayPal Developer Dashboard (developer.paypal.com → Apps & Credentials → your app), with Transaction search turned on in the app's features. |
| Secret | required | The same app's secret (Apps & Credentials → your app → Secret key). Kept in Studio's keystore. |
| Environment | `live` | `live` reads your real account (api-m.paypal.com); `sandbox` reads a sandbox account (api-m.sandbox.paypal.com). The app's credentials must be from the same environment. |
| Start date | none | Transactions from this day on (YYYY-MM-DD). Empty for the last three years, which is as far back as PayPal's transaction search goes. |
| Days per request window | `7` | Transactions are read in windows this long (PayPal allows at most 31 days, and at most 10,000 transactions, per search); the cursor is saved after each. Make it shorter for a very busy account. |
| Hours to read again | `6` | Each incremental sync also reads transactions this many hours before the saved cursor. PayPal says a transaction can take up to three hours to appear in the search. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `transactions` | `GET /v1/reporting/transactions` | `transaction_id` | `transaction_initiation_date` |
| `balances` | `GET /v1/reporting/balances` | `currency` | full refresh |
| `disputes` | `GET /v1/customer/disputes` | `dispute_id` | `update_time` |
| `invoices` | `GET /v2/invoicing/invoices` | `id` | full refresh |
| `products` | `GET /v1/catalogs/products` | `id` | full refresh |
| `plans` | `GET /v1/billing/plans` | `id` | full refresh |
| `subscriptions` | `GET /v1/billing/subscriptions` | `id` | full refresh |

- **Transactions** are read with `fields=all` and `balance_affecting_records_only=Y` (one row per transaction ID), in windows of creation time (`start_date`/`end_date`, at most 31 days), 500 to a page with `page` until `total_pages`. Each incremental sync starts the **Hours to read again** before the saved cursor, because PayPal shows a transaction up to three hours late (`last_refreshed_datetime`); rows read twice keep one copy by key. A transaction whose status changes later (a pending payment completing, for example) is read again only if it falls within that look-back; refunds and reversals come as transactions of their own (event code `T1107` and others). Amounts are in `amount`, `fee_amount` and the like with the `currency`; the payer's details are columns, and the cart, shipping, incentive and auction details are JSON. PayPal answers a search of more than 10,000 transactions with an error: make **Days per request window** shorter.
- **Disputes** are incremental by `update_time` (`update_time_after`/`update_time_before`, in windows of 30 days, 50 to a page with `page`). PayPal lists disputes updated in the last 180 days only, so older disputes are never read.
- **Balances** are the current balance of each currency (`as_of_time` says when PayPal last refreshed them).
- **Invoices**, **products**, **plans** and **subscriptions** have no "changed since" filter in their list endpoints and are read in full on every sync (invoices 100 to a page, the others 20). Plans are asked for whole (`Prefer: return=representation`), with billing cycles, payment preferences and taxes as JSON.
- Rate limits (HTTP 429 `RATE_LIMIT_REACHED`) are waited out and retried.
- Left out for now: the daily and balance summaries of the transaction search, orders and payments (PayPal's Orders and Payments APIs read one record by ID and have no list), payouts, and transactions that do not affect the balance (such as holds).

## Tests

- `npm test`: the config has no problems, row and schema mapping, sign-in, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: the token endpoint and 2,430 transactions (a sale month read in three pages of 500, 30 that do not affect the balance, and the newest three hours not yet shown), 3 balances, 130 disputes (two pages in the newest window), 230 invoices (three pages), 45 products, 12 plans and 64 subscriptions, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,884 rows over 7 streams), new and changed data, and an incremental sync (367 rows: 8 transactions (6 new, 2 read again in the look-back), 2 disputes, and the full-refresh streams again). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from PayPal's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real PayPal account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
