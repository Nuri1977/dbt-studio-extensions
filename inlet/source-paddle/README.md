# Inlet source: Paddle

A **Paddle** source for [Rosetta Inlet](../core): reads products, prices, discounts, discount groups, customers (with their addresses and businesses, if you choose), subscriptions, transactions, adjustments, events and notification destinations of a **Paddle Billing** account through the **Paddle API** (version 1, `https://api.paddle.com`, or `https://sandbox-api.paddle.com` for the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Paddle's API reference, in the shape it documents. This source has **not been run against a real Paddle account yet**, and not yet in the desktop app.

This source is for Paddle Billing. Accounts on Paddle Classic (the older vendors API) are not covered.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paddle-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Paddle**, and fill in the form.

## Signing in

Paddle's API takes an **API key** as a Bearer token (`Authorization: Bearer …`). Live and sandbox are separate accounts with separate keys, and a key works only in its own environment.

1. Pick the **Environment**: `live` for your real account, `sandbox` for your sandbox account.
2. In Paddle (in that environment), **My account → Settings → Authentication → API keys → New API key**. Give it a name, an expiry date and **read** permissions for the streams you sync: `product.read`, `price.read`, `discount.read`, `customer.read`, `address.read` and `business.read` (for addresses and businesses), `subscription.read`, `transaction.read`, `adjustment.read`, `notification.read` (events) and `notification_setting.read`. It needs no write permission.
3. Copy the key at once: Paddle shows it only once. Live keys start `pdl_live_apikey_`, sandbox keys `pdl_sdbx_apikey_`; a key of the other environment is caught before anything is sent. Older keys without that prefix are taken in either.

**Test source** asks for the list of event types (`GET /event-types`), which Paddle suggests for checking a key, since it needs no permission of its own. A stream whose permission the key lacks fails on its own with Paddle's `forbidden` error. The key is kept in Studio's keystore. Every request also sends `Paddle-Version: 1`, the version the columns are written for.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `live` | `live` (`api.paddle.com`) or `sandbox` (`sandbox-api.paddle.com`). |
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read transactions changed on or after this day, and events from this day (YYYY-MM-DD). Empty for every transaction and the last 89 days of events. The other streams are always read whole. |
| Read addresses and businesses | off | Adds the `addresses` and `businesses` streams. Paddle lists them one customer at a time, so this takes two requests for every customer. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `products` | `GET /products` | `id` | Full refresh |
| `prices` | `GET /prices` | `id` | Full refresh |
| `discounts` | `GET /discounts` | `id` | Full refresh |
| `discount_groups` | `GET /discount-groups` | `id` | Full refresh |
| `customers` | `GET /customers` | `id` | Full refresh |
| `addresses` (if chosen) | `GET /customers/{customer_id}/addresses` | `id` | Full refresh |
| `businesses` (if chosen) | `GET /customers/{customer_id}/businesses` | `id` | Full refresh |
| `subscriptions` | `GET /subscriptions` | `id` | Full refresh |
| `transactions` | `GET /transactions` | `id` | Incremental on `updated_at` |
| `adjustments` | `GET /adjustments` | `id` | Full refresh |
| `events` | `GET /events` | `event_id` | Incremental on `occurred_at` |
| `notification_settings` | `GET /notification-settings` | `id` | Full refresh |

- **Paging** as Paddle documents it: each answer's `meta.pagination.next` link (which carries the `after` cursor and the other query parameters) is followed until `meta.pagination.has_more` is false; Paddle sends a `next` link even on the last page. Pages are as large as Paddle allows: 200 for most lists, 30 for transactions and 50 for adjustments. Lists other than transactions are read in ID order (`order_by=id[ASC]`).
- **Archived records**: products, prices, discounts, customers, addresses and businesses list only active ones unless asked, so they are asked for `status=active,archived`. Subscriptions are asked for every status (active, canceled, past_due, paused, trialing).
- **Transactions** are asked for oldest change first (`order_by=updated_at[ASC]`) from the saved cursor (or the start date) with `updated_at[GTE]`, so each incremental sync reads the transaction at the cursor again along with the ones changed since. Totals from `details.totals` (`subtotal`, `discount`, `tax`, `total`, `grand_total`, `fee`, `earnings`) are whole numbers in the currency's lowest unit (cents); `fee` and `earnings` are empty until a transaction is billed. All totals, payout totals (in your payout currency, once completed), line items, items and payment attempts are kept as JSON.
- **Events** are asked for in ID order from the saved cursor (or the start date, or 89 days back) with `from`. Paddle keeps events 90 days, so `from` is never set more than 89 days back. Each event's entity is kept whole in `data` (JSON), with its ID in `entity_id`.
- **Addresses and businesses** are read for every customer, archived ones included. With many customers this is slow: Paddle allows 240 requests a minute from one IP address.
- **Notification destinations** leave out `endpoint_secret_key`, the secret used to check webhook signatures. `subscribed_events` is the list of event type names.
- Prices' and subscriptions' billing cycles, trial periods, quantities and scheduled changes are columns; price overrides by country, discounts' `restrict_to`, subscription items and custom data are JSON. Discount amounts stay text, since they are a percentage or an amount depending on the type.
- Rate limits (HTTP 429 `too_many_requests`) are retried after Paddle's `Retry-After`.
- Left out for now: subscription and transaction previews (not lists), saved payment methods and credit balances (listed one customer at a time), customer portal sessions, invoice PDFs, reports (made asynchronously), simulations, the Explore metrics API, and notifications (delivery attempts of webhooks; the events stream has what happened). Subscriptions and adjustments have no time filter in the API, so they are read whole each sync.

## Tests

- `npm test`: the config has no problems, both environments, the Bearer key and `Paddle-Version` header, keys of the wrong environment, error texts with and without field errors, the addresses and businesses choice, the transactions and events time filters (the 89-day floor), paging and page sizes per endpoint, row mapping (amounts as numbers, nested fields, the left-out webhook secret), **Test source** (signed in, refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 260 products, 520 prices, 230 discounts, 12 discount groups, 450 customers with 563 addresses and 90 businesses, 380 subscriptions, 700 transactions (40 changed before the start date), 120 adjustments, 1,140 events over 95 days (Paddle keeps 90), 3 notification destinations, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,356 rows over 12 streams), new and changed data, and an incremental sync (6 transactions and 5 events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Paddle's own API reference (developer.paddle.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Paddle account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
