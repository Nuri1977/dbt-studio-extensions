# Inlet source: BigCommerce

A **BigCommerce** source for [Rosetta Inlet](../core): reads products, variants, categories, brands, customers, newsletter subscribers, orders, order line items and coupons of a BigCommerce store through BigCommerce's REST Management API (`https://api.bigcommerce.com/stores/{store_hash}`): **v3** for the catalog, customers and subscribers, and **v2** where v3 has no list (orders, an order's products, coupons).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from BigCommerce's API reference, in the shape it documents. This source has **not been run against a real BigCommerce store yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bigcommerce-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → BigCommerce**, and fill in the form.

## Signing in

The access token of a store-level API account, sent in the `X-Auth-Token` header as BigCommerce asks.

1. Sign in to the store's control panel as the store owner (or a user allowed to manage API accounts).
2. Open **Settings → Store-level API accounts** (under *API*) and choose **Create API account** (token type *V2/V3 API token*).
3. Give it a name, and set these scopes to **read-only**: **Products**, **Customers**, **Orders** and **Marketing** (coupons). Leave the rest at *None*. Scopes cannot be changed later; a missing scope means a new account.
4. **Save**. BigCommerce shows the **Access token** and the **API path** once (it also offers them as a file); copy both.
5. In the form, paste the access token, and the API path or just the store hash in it (`abc123` in `https://api.bigcommerce.com/stores/abc123/v3/`).

The token is kept in Studio's keystore. A store-level token does not run out; deleting the API account in the control panel revokes it.

## Settings

| Field | Default | Notes |
|---|---|---|
| Store hash | required | The part after `/stores/` in the API path (`abc123`). The whole API path, or the store's `store-abc123.mybigcommerce.com` address, works too. |
| Access token | required | The access token of a store-level API account with read-only Products, Customers, Orders and Marketing scopes. Kept in Studio's keystore. |
| Start date | none | Read only products, customers, subscribers and orders changed on or after this day (YYYY-MM-DD, in UTC). Empty for all history. |
| Minutes to read again | `5` | Each incremental sync also reads records changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `products` | `GET /v3/catalog/products` | `id` | incremental on `date_modified` |
| `variants` | `GET /v3/catalog/variants` | `id` | full refresh |
| `categories` | `GET /v3/catalog/trees/categories` | `category_id` | full refresh |
| `brands` | `GET /v3/catalog/brands` | `id` | full refresh |
| `customers` | `GET /v3/customers` | `id` | incremental on `date_modified` |
| `subscribers` | `GET /v3/customers/subscribers` | `id` | incremental on `date_modified` |
| `orders` | `GET /v2/orders` | `id` | incremental on `date_modified` |
| `order_products` | `GET /v2/orders/{id}/products` | `id` | incremental on `order_date_modified` (the order's `date_modified`) |
| `coupons` | `GET /v2/coupons` | `id` | full refresh |

- Every list is read 250 to a page (`limit=250`, `page=1, 2, ...`). v3 lists stop at `meta.pagination.total_pages`; v2 lists stop on a short page or an empty answer (BigCommerce's v2 answers an empty page with `204 No Content`).
- Incremental streams ask only for what changed since the saved cursor, less **Minutes to read again**: `date_modified:min` on v3 lists and `min_date_modified` on orders, as an ISO time in UTC, sorted oldest first (`sort=date_modified`); rows read twice keep one copy by key.
- **Order products** are read order by order for the orders changed since the saved cursor, each line with its order's `date_modified` as `order_date_modified`. The orders list itself is read once more to find those orders (from the start date, without asking for their products), so a store with many orders takes a while to scan.
- Variants, categories, brands and coupons have no change filter in the API, so each sync reads them in full and replaces the table.
- Times are timestamps with a time zone: v3 sends ISO 8601, v2 RFC 2822 (`Wed, 01 Jan 2025 00:00:00 +0000`); an empty `date_shipped` or `expires` is null. v2 amounts come as text with four decimals (`"336.3200"`) and are numbers in the warehouse. Product custom fields, category IDs, option values, billing addresses, product options and coupon rules are JSON.
- Rate limits (HTTP 429, with `X-Rate-Limit-Time-Reset-Ms`) are waited out and retried.
- Categories come from the category trees endpoint (BigCommerce marks `/v3/catalog/categories` as deprecated); a store with several storefronts gets each tree's categories with their `tree_id`.
- Left out for now: carts and checkouts, shipping addresses and shipments of orders, order refunds and transactions, price lists, product images, modifiers and reviews, customer addresses and attributes, promotions (v3), store information and webhooks.

## Tests

- `npm test`: the config has no problems, store hash, sign-in, change filters, paging (v3 meta, v2 arrays and 204), rows (RFC 2822 times, amounts in text), order products by changed order, **Test source** on a refused token, a missing scope and a wrong store, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 620 products (20 changed before the start date), 900 variants, 40 categories, 15 brands, 520 customers, 300 subscribers, 160 orders with 1 to 3 lines each, 250 coupons (so the second page answers 204), and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (3,055 rows over 9 streams), new and changed records, and an incremental sync (22 rows on the incremental streams, plus 1,205 on the full-refresh streams). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from BigCommerce's own API reference, in the shape it documents; it was not captured from a real store.
- **Not tested against a real BigCommerce store yet**, and not yet run in the desktop app. A run with a real store may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
