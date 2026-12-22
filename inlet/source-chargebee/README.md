# Inlet source: Chargebee

A **Chargebee** source for [Rosetta Inlet](../core): reads customers, subscriptions, invoices, credit notes, transactions, the product catalog (items and item prices on Product catalog 2.0, plans and addons on 1.0), coupons and events of a Chargebee site through Chargebee's API v2 (`https://{site}.chargebee.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Chargebee's API reference, in the shape it documents. This source has **not been run against a real Chargebee site yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-chargebee-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Chargebee**, and fill in the form.

## Signing in

An API key of the site, sent as the user name of HTTP Basic sign-in with an empty password, as Chargebee's API asks.

1. Sign in to Chargebee and open the site to read (a test site's address usually ends in `-test`).
2. Open **Settings → Configure Chargebee → API keys and webhooks → API keys**.
3. **Add API key → Read-only key**, with access to **all operations**, give it a name, and create it.
4. Copy the key into the form, and type the site (the first part of the address, `acme` for `acme.chargebee.com`).

A read-only key is enough for every stream. The key is kept in Studio's keystore. Each key belongs to one site; a test site and a live site need a connection each.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site | required | The first part of your Chargebee address: `acme` for `acme.chargebee.com`. The whole address works too. |
| API key | required | A read-only API key of the same site. Kept in Studio's keystore. |
| Product catalog | `2.0` | Which product catalog the site uses: `2.0` (items and item prices) for sites made since 2021, `1.0` (plans and addons) for older sites that have not moved. **Test source** asks for the catalog's list and says if the setting is the wrong one. |
| Start date | none | Read only records changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Include deleted records | on | Also read deleted customers, subscriptions, invoices, credit notes, transactions, plans and addons (`include_deleted=true`); they come with `deleted` = true, so a deletion reaches the warehouse. |
| Minutes to read again | `10` | Each incremental sync also reads records changed this many minutes before the saved cursor. Chargebee's lists are eventually consistent, so a change can show a little late. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `customers` | `GET /customers` | `id` | `updated_at` |
| `subscriptions` | `GET /subscriptions` | `id` | `updated_at` |
| `invoices` | `GET /invoices` | `id` | `updated_at` |
| `credit_notes` | `GET /credit_notes` | `id` | `updated_at` |
| `transactions` | `GET /transactions` | `id` | `updated_at` |
| `items` (catalog 2.0) | `GET /items` | `id` | `updated_at` |
| `item_prices` (catalog 2.0) | `GET /item_prices` | `id` | `updated_at` |
| `plans` (catalog 1.0) | `GET /plans` | `id` | `updated_at` |
| `addons` (catalog 1.0) | `GET /addons` | `id` | `updated_at` |
| `coupons` | `GET /coupons` | `id` | `updated_at` |
| `events` | `GET /events` | `id` | `occurred_at` |

- Every list is read 100 to a page (`limit=100`), following `next_offset` until it is gone. Chargebee wraps each record in an object named after its kind (`{ "customer": { ... } }`, a subscription with its customer and card beside it); the source takes the record out of its wrapper and leaves the rest.
- Each stream asks only for what changed since the saved cursor (`updated_at[after]`, or `occurred_at[after]` for events, in Unix seconds, from one second before the cursor less **Minutes to read again**); rows read twice keep one copy by key. Customers, subscriptions, invoices, transactions, items and item prices are sorted by `updated_at` (`sort_by[asc]`), as Chargebee advises for this filter; credit notes can only be sorted by `date` and coupons, plans and addons not by `updated_at`, so those are filtered but not sorted. Chargebee sets `updated_at` only on records changed after late 2016; with a start date, older records that were never changed since are not read.
- Times are Unix seconds in the API and timestamps with a time zone in the warehouse. **Amounts are in the currency's smallest unit (cents)**, as Chargebee sends them (`total`, `amount_due`, `mrr` and the like). Line items, taxes, linked payments, subscription items, addresses and metadata are JSON.
- **Events** are Chargebee's audit trail of changes (`event_type` such as `subscription_cancelled`), with the records the event is about in `content` (JSON).
- Rate limits (HTTP 429 `api_request_limit_exceeded`) are waited out and retried.
- Left out for now: item families, attached items, differential prices, quotes, orders, gifts, unbilled charges, usage records, payment sources and hosted pages; the line items of very long invoices beyond what the invoice itself carries (`line_items_next_offset`); and Chargebee's site-wide "all sites" view.

## Tests

- `npm test`: the config has no problems, site and settings, row mapping out of the wrapper, sign-in, the catalog switch, **Test source** on the wrong catalog, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 320 customers (20 changed before the start date, 6 deleted), 250 subscriptions, 480 invoices, 45 credit notes, 600 transactions, 8 items, 25 item prices, 12 coupons and 700 events, a Product catalog 2.0 site that refuses the 1.0 lists, and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,420 rows over 9 streams), new, changed and deleted records, and an incremental sync (30 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Chargebee's own API reference (API v2), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Chargebee site yet**, and not yet run in the desktop app. A run with a real site may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
