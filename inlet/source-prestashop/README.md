# Inlet source: PrestaShop

A **PrestaShop** source for [Rosetta Inlet](../core): reads orders, order details, order histories, order states, customers, addresses, products, combinations, categories, carts, stock, manufacturers, carriers and currencies of a PrestaShop shop through its **webservice** (`https://<your shop>/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few hooks ([hooks.js](hooks.js)) for PrestaShop's times, empty lists and translated fields. It talks to the shop with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from PrestaShop's webservice documentation, in the shape it documents. This source has **not been run against a real shop yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-prestashop-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PrestaShop**, and fill in the form.

## Signing in

1. In the shop's back office, **Advanced Parameters → Webservice**: switch **Enable PrestaShop's webservice** on and save.
2. **Add new webservice key**, generate a key, and give it **View (GET)** on the resources you sync: `orders`, `order_details`, `order_histories`, `order_states`, `customers`, `addresses`, `products`, `combinations`, `categories`, `carts`, `stock_availables`, `manufacturers`, `carriers`, `currencies`.
3. Paste the key. It is sent as the Basic auth user name with an empty password, as PrestaShop documents. Some servers drop the `Authorization` header; then switch on **Send the key in the address** (the key goes in the `ws_key` query parameter).

**Test source** asks for the webservice's list of resources (`GET /api/?output_format=JSON`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Shop address | required | The shop's address, like `https://shop.example.com`. |
| Webservice key | required | Kept in Studio's keystore. |
| Shop time zone | `UTC` | PrestaShop writes times without a zone, in the shop's time zone; this turns them into UTC. |
| Start date | none | Read changed records from this day (YYYY-MM-DD). Empty for all history. |
| Language ID | none | Which language to read translated fields in. Empty for the shop's default. |
| Shop ID (multistore) | none | Read one shop of a multistore install. |
| Send the key in the address | off | For servers that drop the `Authorization` header. |

## Streams

| Stream | Resource | Key | Sync |
|---|---|---|---|
| `orders` | `/api/orders` | `id` | Incremental on `date_upd` |
| `order_details` | `/api/order_details` | `id` | Full refresh |
| `order_histories` | `/api/order_histories` | `id` | Incremental on `date_add` |
| `order_states` | `/api/order_states` | `id` | Full refresh |
| `customers` | `/api/customers` | `id` | Incremental on `date_upd` |
| `addresses` | `/api/addresses` | `id` | Incremental on `date_upd` |
| `products` | `/api/products` | `id` | Incremental on `date_upd` |
| `combinations` | `/api/combinations` | `id` | Full refresh |
| `categories` | `/api/categories` | `id` | Incremental on `date_upd` |
| `carts` | `/api/carts` | `id` | Incremental on `date_upd` |
| `stock_availables` | `/api/stock_availables` | `id` | Full refresh |
| `manufacturers` | `/api/manufacturers` | `id` | Incremental on `date_upd` |
| `carriers` | `/api/carriers` | `id` | Full refresh |
| `currencies` | `/api/currencies` | `id` | Full refresh |

- Every request asks for `output_format=JSON` and `display=full`, and pages with `limit=<offset>,100`.
- Incremental streams filter with `filter[date_upd]=[from,to]` (or `date_add`) and `date=1`, in the shop's local time, and sort by that field.
- Times without a zone are read in the shop's time zone and written as UTC; `0000-00-00 00:00:00` becomes null. Yes/no fields (`"1"`/`"0"`) become booleans. Translated fields are read in the chosen language.
- Answers are wrapped in the resource's name (`{"orders": [...]}`), and an empty list comes as `[]`; both are read.
- Customers' password hashes and secure keys are left out.
- Left out for now: images, specific prices, cart rules, messages and customer threads, warehouses, taxes and zones, and other modules' resources.

## Tests

- `npm test`: 15 unit tests (the config has no problems, both ways of sending the key, the shop address, time zones and the date filter, empty lists and translated fields, paging, row mapping, **Test source**, registration) and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse, with one 429 on the way: check, a refused key, discover, a first sync (6,419 rows over 14 streams), new and changed data, and an incremental sync (orders 6, order histories 10, customers 4, addresses 3, products 4, categories 2, carts 5, manufacturers 1; the full-refresh streams read whole again, 2,804 rows in all). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from PrestaShop's own webservice documentation, in the shape it documents; it was not captured from a real shop.
- **Not tested against a real PrestaShop shop yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
