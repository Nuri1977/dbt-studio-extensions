# Inlet source: Braintree

A **Braintree** source for [Rosetta Inlet](../core): reads transactions, refunds, disputes, customers, subscriptions and merchant accounts of a Braintree gateway through Braintree's GraphQL API (`https://payments.braintree-api.com/graphql`, or `https://payments.sandbox.braintree-api.com/graphql` for a sandbox account), sent with the `Braintree-Version` header `2026-12-22` (a setting).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-braintree-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Braintree**, and fill in the form.

## Signing in

An API key: a public key and a private key, sent as HTTP Basic auth (`public key:private key`), as Braintree's GraphQL guide describes.

1. Sign in to the Braintree Control Panel (production, or the sandbox).
2. Open **Settings** (the gear) → **API** → **API Keys**, and **View** a key (or **Generate New API Key**).
3. Copy the **Public Key** and the **Private Key**.
4. In the form, pick the same **Environment** as the keys.

An API key acts with the role of the user it belongs to; use a user whose role can see transactions, customers, disputes and subscriptions. The private key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | production | Production for your live gateway, Sandbox for a sandbox account. The keys belong to one of the two. |
| Public key | required | An API key's public key (Control Panel → Settings → API → API Keys → View). |
| Private key | required | The same API key's private key. Kept in Studio's keystore. |
| Start date | none | Transactions, refunds and customers created on or after this day, and disputes whose status changed on or after it (YYYY-MM-DD). Empty for all history. |
| Look back (days) | 7 | On an incremental sync, transactions and refunds created this many days before the last sync are read again, because their status keeps changing (submitted, settling, settled) for a few days. |
| Search window (days) | 30 | Transactions, refunds and customers are searched this many days at a time, so each search stays small and a long first sync can stop and go on. |
| API version | 2026-12-22 | The `Braintree-Version` header (a date) that fixes the API's behaviour. |

## Streams

| Stream | Query | Key | Incremental cursor |
|---|---|---|---|
| `merchant_accounts` | `viewer { merchant { merchantAccounts } }` | `id` | full refresh |
| `transactions` | `transactions(input: { createdAt })` | `id` | `created_at` (with lookback) |
| `refunds` | `refunds(input: { createdAt })` | `id` | `created_at` (with lookback) |
| `disputes` | `disputes(input: { effectiveDate })` | `id` | `last_status_date` |
| `customers` | `customers(input: { createdAt })` | `id` | `created_at` |
| `subscriptions` | `recurringBillingSubscriptions(input: { status })` | `id` | full refresh |

- The searches are Braintree's top-level search queries (the older `search { … }` field is deprecated since July 2026). Each is read 50 at a time with Relay paging (`first`, `after`, `pageInfo`).
- Braintree's searches have no "changed since" filter for transactions, refunds or customers, so they are incremental by creation time: transactions and refunds created in the lookback window are read again to catch status changes; a customer changed after it was created is only caught by a full refresh.
- Disputes are found by the day a status change took effect (`effectiveDate`), so a dispute that is won, lost or accepted is read again; `last_status_date` is the newest status day in its history.
- Subscriptions are read in full (every status) on each sync.
- Braintree answers most errors with HTTP 200 and an `errors` list; the hook in `hooks.js` turns those into errors (authentication and authorization errors as settings problems). Rate limits (HTTP 429) are waited out and retried.
- Amounts are numbers, with the currency in `currency_code`; `status_history`, `custom_fields`, `refund_ids`, `dispute_ids` and `transaction_ids` are JSON. Card brand and last four digits are taken from the transaction's payment method snapshot; PayPal payments give the payer's email.
- Not read yet: payment methods in the vault, verifications, subscription plans, add-ons and discounts, settlement batch summaries.

## Tests

- `npm test`: the config has no problems, row mapping, request shape, the hooks, sign-in and the version header, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 merchant accounts, 520 transactions, 52 refunds, 12 disputes, 180 customers and 40 subscriptions, served from the GraphQL queries the connector sends, and one 429) through the Inlet core into a DuckDB warehouse: check, a refused key, discover, a first sync (807 rows over 6 streams), new and changed data, and an incremental sync (40 transactions (34 in the lookback, 2 of them now settled, and 6 new), 6 refunds, 3 disputes, 4 customers and 41 subscriptions). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Braintree's own GraphQL reference and schema, in the shape they document; it was not captured from a real account.
- **Not tested against a real Braintree account (production or sandbox) yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
