# Inlet source: Stripe

A **Stripe** source for [Rosetta Inlet](../core): reads customers, charges, payment intents, refunds, invoices, subscriptions, products, prices, balance transactions, payouts, disputes and events from a Stripe account into any Inlet destination.

It talks to Stripe's REST API (`https://api.stripe.com/v1`) with Node's own `fetch`, so it bundles no Stripe library.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. The key is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-stripe-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Stripe**, and paste a key.

## Settings

| Field | Default | Notes |
|---|---|---|
| Secret or restricted key | none | Required. A restricted key with **read** access to the objects you sync is best (Developers → API keys → Create restricted key). Test-mode keys read test data. |
| Start date | all history | Objects created on or after this day. |
| Connected account | none | Only for a Stripe Connect platform: an `acct_` id to read instead of your own account (sent as `Stripe-Account`). |
| Days to read again | 0 | Each incremental sync also reads objects created this many days before the saved cursor. |
| Days per request window | 30 | Lists are read in windows of creation time; the cursor is saved after each window. |
| API version | `2026-09-30.endive` | Sent as `Stripe-Version`, so the shape of the objects does not change when your account's default version does. Empty uses the account default. |

## Streams

| Stream | Stripe list | Notes |
|---|---|---|
| `customers` | `/v1/customers` | |
| `charges` | `/v1/charges` | |
| `payment_intents` | `/v1/payment_intents` | |
| `refunds` | `/v1/refunds` | |
| `invoices` | `/v1/invoices` | `lines` as JSON |
| `subscriptions` | `/v1/subscriptions?status=all` | canceled ones too; `items` as JSON |
| `products` | `/v1/products` | |
| `prices` | `/v1/prices` | |
| `balance_transactions` | `/v1/balance_transactions` | |
| `payouts` | `/v1/payouts` | |
| `disputes` | `/v1/disputes` | |
| `events` | `/v1/events` | every change Stripe kept (the last 30 days), with the changed object in `data` |

- Every stream has `id` as its key and `created` as its cursor. Times (`created`, `canceled_at`, `period_end` and the like) are written as timestamps; nested objects (`address`, `metadata`, `outcome`, `payment_method_details`) as JSON.
- Incremental reads objects created at or after the saved `created`, so the newest object of the last sync is read again and the destination keeps it once.
- Stripe's lists filter on creation time only. A change to an object after it was synced (a customer's new email, a subscription that ended) comes in on a full refresh, or through the `events` stream. For tables that change, full refresh with overwrite is the simple choice; for large tables that only grow (charges, balance transactions), incremental.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/stripeApi.js`: one sample object per type in the shape of Stripe's API reference, made into 1,179 objects, served with Stripe's paging and `created` filters) through the Inlet core into a DuckDB warehouse: check, a refused key, discover, a first sync of all 12 streams (1,179 rows), new objects, and an incremental sync (48 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Stripe account yet.** The recorded data follows Stripe's documentation; a run with a real key may show fields or behaviour it does not.
