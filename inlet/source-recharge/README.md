# Inlet source: Recharge

A **Recharge** source for [Rosetta Inlet](../core): reads customers, addresses, subscriptions, one-time products, charges, orders, discounts and plans of a Recharge store through the Recharge API, version **2021-11** (which Recharge now also calls v2), at `https://api.rechargeapps.com`.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Recharge's API reference, in the shape it documents. This source has **not been run against a real Recharge store yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-recharge-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Recharge**, and fill in the form.

## Signing in

A Recharge API token, sent in the `X-Recharge-Access-Token` header, with the API version in `X-Recharge-Version: 2021-11`, as Recharge asks.

1. Sign in to the Recharge merchant portal as the store owner (by default only store owners see API tokens; an owner can let a staff account in).
2. Open **Tools & apps → API tokens** and choose **Create an API token**.
3. Give it a name and a contact email.
4. Set **read access** for customers, subscriptions, orders (charges and orders), discounts, products and plans; nothing needs write access.
5. Choose an expiry (Recharge suggests 90 days or less; a token can also have none) and **Save**.
6. Copy the token into the form.

The token is kept in Studio's keystore. **Test source** shows the token's name and when it expires; an expired token is refused (HTTP 401, "The access token expired") and needs a new one.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | A Recharge API token with read access. Kept in Studio's keystore. |
| Start date | none | Read only records changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Minutes to read again | `10` | Each incremental sync also reads records changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `customers` | `GET /customers` | `id` | incremental on `updated_at` |
| `addresses` | `GET /addresses` | `id` | incremental on `updated_at` |
| `subscriptions` | `GET /subscriptions` | `id` | incremental on `updated_at` |
| `onetimes` | `GET /onetimes` | `id` | incremental on `updated_at` |
| `charges` | `GET /charges` | `id` | incremental on `updated_at` |
| `orders` | `GET /orders` | `id` | incremental on `updated_at` |
| `discounts` | `GET /discounts` | `id` | incremental on `updated_at` |
| `plans` | `GET /plans` | `id` | incremental on `updated_at` |

- Every list is read 250 to a page (`limit=250`) with Recharge's cursor paging: the first page asks for `updated_at_min` (the saved cursor less **Minutes to read again**, as `YYYY-MM-DDTHH:MM:SS` in UTC) sorted oldest first (`sort_by=updated_at-asc`); the next pages send only `cursor` (the answer's `next_cursor`) and `limit`, as Recharge requires. Rows read twice keep one copy by key.
- Times are timestamps with a time zone; next charge days (`next_charge_scheduled_at`, a charge's `scheduled_at`) are dates. Amounts come as text (`"29.00"`) and are numbers in the warehouse. The store platform's IDs (`external_customer_id`, `external_product_id`, `external_order_id` ...) are taken out of their `{ "ecommerce": ... }` objects. Line items, discounts, tax and shipping lines, addresses and properties are JSON.
- **Charges**: Recharge lists processed charges (success, refunded, partially refunded) only for 90 days after they were processed; older ones are not in the API's list (use Recharge's exports for them). Orders keep the full history.
- Rate limits (HTTP 429) are waited out and retried.
- Left out for now: products (Recharge's product catalog, which plans replace), payment methods, credit accounts and adjustments, bundle selections, metafields, events, checkouts and the store's settings; `include` expansions.

## Tests

- `npm test`: the config has no problems, sign-in and API version, the first-page filter and cursor-only next pages, paging on `next_cursor` (or `next`), rows (amounts, nested IDs, days), **Test source** on a good token, a refused token, a wrong version and a token without read access, error texts, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 420 customers (20 changed before the start date), 450 addresses, 600 subscriptions, 80 one-time products, 700 charges, 650 orders, 30 discounts and 24 plans, a server that refuses any parameter beside `limit` on a cursor page, and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (2,934 rows over 8 streams), new and changed records, and an incremental sync (23 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Recharge's own API reference (version 2021-11), in the shape it documents; it was not captured from a real store.
- **Not tested against a real Recharge store yet**, and not yet run in the desktop app. A run with a real store may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
