# Inlet source: Square

A **Square** source for [Rosetta Inlet](../core): reads locations, payments, refunds, orders, customers, catalog objects, team members, invoices and inventory counts of a Square seller account through Square's API v2 (`https://connect.squareup.com/v2`, or `https://connect.squareupsandbox.com/v2` for the sandbox), with `Square-Version: 2026-11-18`.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-square-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Square**, and fill in the form.

## Signing in

An access token, sent as `Authorization: Bearer …`.

1. Sign in to the Square Developer Console (developer.squareup.com/apps) with the seller account and open your application (or create one).
2. Open **Credentials**, pick **Production** (or **Sandbox**) at the top, and copy the **Access token**.
3. In the form, pick the same **Environment** as the token.

A personal access token reaches everything in the seller account; Square has no read-only personal token. An OAuth access token with only the read permissions (`MERCHANT_PROFILE_READ`, `PAYMENTS_READ`, `ORDERS_READ`, `CUSTOMERS_READ`, `ITEMS_READ`, `EMPLOYEES_READ`, `INVOICES_READ`, `INVENTORY_READ`) works too, but Square's OAuth access tokens run out after 30 days and this source does not renew them yet. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | A personal access token from the Square Developer Console (developer.squareup.com/apps → your application → Credentials → Production, or Sandbox, access token). Kept in Studio's keystore. |
| Environment | `production` | `production` reads your real seller account (connect.squareup.com); `sandbox` reads a sandbox test account (connect.squareupsandbox.com). The token must be from the same environment. |
| Start date | none | Payments, refunds, orders and customers changed on or after this day, and payments and refunds created on or after it (YYYY-MM-DD). Empty for all history. |
| API version | `2026-11-18` | The Square-Version sent with each request. Change it only to try a newer version. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `locations` | `GET /locations` | `id` | full refresh |
| `payments` | `GET /payments` (each location) | `id` | `updated_at` |
| `refunds` | `GET /refunds` | `id` | `updated_at` |
| `orders` | `POST /orders/search` (each location) | `id` | `updated_at` |
| `customers` | `POST /customers/search` | `id` | `updated_at` |
| `catalog_objects` | `POST /catalog/search` | `id` | `updated_at` |
| `team_members` | `POST /team-members/search` | `id` | full refresh |
| `invoices` | `GET /invoices` (each location) | `id` | full refresh |
| `inventory_counts` | `POST /inventory/counts/batch-retrieve` | `catalog_object_id, location_id, state` | `calculated_at` |

- **Payments** are read one location at a time (Square lists only the main location's payments when no location is given), oldest change first (`updated_at_begin_time`, `sort_field=UPDATED_AT`), 100 to a page. **Refunds** are read for every location at once by `updated_at_begin_time`. Both also send `begin_time` (creation time) from the start date, because Square otherwise lists only the last year.
- **Orders** are searched one location at a time with an `updated_at` filter, sorted by `UPDATED_AT` (Square needs the sort to match the filter), 500 to a page. **Customers** are searched with an `updated_at` filter, 100 to a page.
- **Catalog objects** are items, item variations, categories, modifier lists, modifiers, taxes and discounts, changed after the saved cursor (`begin_time`), deleted ones included (`is_deleted`). The type's own data (`item_data`, `item_variation_data` …) is in `data`, and its name in `name`. Images and other catalog types are left out for now.
- **Inventory counts** are the current count of each item variation in each location and state, changed after the saved cursor (`updated_after`).
- Incremental streams read five minutes before the saved cursor again, because Square says new and changed records can take a few seconds to show; rows read twice keep one copy by key.
- **Locations**, **team members** and **invoices** are small or have no "changed since" filter and are read in full on every sync. Invoices are read for each location (Square needs the location), 200 to a page.
- Money is in the currency's smallest unit (cents), as Square sends it. Line items, taxes, discounts, fulfillments, tenders, addresses and the like are JSON.
- Rate limits (HTTP 429 `RATE_LIMITED`) are waited out and retried.
- Left out for now: inventory changes (adjustments history), loyalty, gift cards, bookings, labor shifts, payouts, disputes and bank accounts.

## Tests

- `npm test`: the config has no problems, row and schema mapping, sign-in, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 locations, 345 payments (260 at the main location, three pages), 30 refunds, 1,270 orders (1,150 at the main location, three pages of 500), 240 customers (three pages), 345 catalog objects (four pages; 5 deleted, 20 images not asked for), 14 team members, 225 invoices (two pages at the main location) and 240 inventory counts, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,712 rows over 9 streams), new and changed data, and an incremental sync (271 rows: 7 payments, 2 refunds, 6 orders, 4 customers, 4 catalog objects and 4 inventory counts (the new and changed ones, and the newest of the last sync read again), and the full-refresh streams again). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Square's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Square account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
