# Inlet source: WooCommerce

A **WooCommerce** source for [Rosetta Inlet](../core): reads orders, order line items, products, product variations, product categories, customers, coupons and refunds of a WooCommerce store through the WooCommerce REST API v3 (`https://<your store>/wp-json/wc/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the query-string sign-in, which a config cannot say on its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-woocommerce-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → WooCommerce**, and fill in the form.

## Signing in

A REST API key with **Read** permission. The store needs WooCommerce 3.5 or later, WordPress 4.4 or later, https, and pretty permalinks (**Settings → Permalinks**, anything but Plain).

1. In WordPress admin, open **WooCommerce → Settings → Advanced → REST API** and press **Add key** (or **Create an API key**).
2. Give it a description, pick the user it acts for (a Shop manager or Administrator sees every order and customer), and set **Permissions** to **Read**.
3. Press **Generate API key** and copy the **Consumer key** and **Consumer secret**. WooCommerce shows the secret only once.

Both are kept in Studio's keystore. They are sent as HTTP Basic over https. Some web servers do not pass the `Authorization` header on to WordPress, and WooCommerce then answers "Consumer key is missing"; for those, set **Send the key as** to `query`, and the key and secret go in the address as `consumer_key` and `consumer_secret` (still over https, but they can end up in the server's logs, so fixing the server is better).

## Settings

| Field | Default | Notes |
|---|---|---|
| Store address | required | The https address of your WordPress site, with its folder if WordPress is in one: `https://shop.example.com`. A trailing `/wp-json/wc/v3` is taken off. |
| Consumer key | required | WooCommerce → Settings → Advanced → REST API → Add key, with Read permission. Kept in Studio's keystore. |
| Consumer secret | required | The consumer secret shown next to the key (WooCommerce shows it only once). Kept in Studio's keystore. |
| Send the key as | `header` | `header` (HTTP Basic, recommended). `query` only when your server drops the Authorization header. |
| Customer role | `customer` | Which WordPress users the `customers` stream reads: `customer` (WooCommerce's own role), `subscriber`, or `all` users. |
| Start date | none | Orders, products, coupons and refunds changed on or after this day (YYYY-MM-DD, in UTC). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `orders` | `GET /orders` | `id` | `date_modified` |
| `order_line_items` | `GET /orders` (each order's `line_items`) | `id` | `order_date_modified` |
| `products` | `GET /products` | `id` | `date_modified` |
| `product_variations` | `GET /products/{id}/variations` | `id` | `date_modified` |
| `product_categories` | `GET /products/categories` | `id` | full refresh |
| `customers` | `GET /customers` | `id` | full refresh |
| `coupons` | `GET /coupons` | `id` | `date_modified` |
| `refunds` | `GET /refunds` | `id` | `date_created` |

- Orders, products, variations and coupons ask only for what changed since the saved cursor (`modified_after` with `dates_are_gmt=true`, `orderby=modified`, `order=asc`), 100 a page, paged with `page` until `X-WP-TotalPages`. `modified_after` is "after", so the read starts one second before the saved cursor and the newest record is read again. Orders of every status are read (`status=any`; trashed orders are not).
- `order_line_items` is read from the same order lists, one row per line item with its `order_id`; when an order changes, its line items are read again. A line item that is removed from an order stays in the warehouse.
- `product_variations` is read for each variable product (`type = variable`) that `products` lists. A variable product changed before the start date is not listed, so its variations are not read either.
- All times come from WooCommerce's `_gmt` fields and are written as UTC; the store-time fields (`date_created` without `_gmt`) are left out. Money amounts are numbers (WooCommerce sends them as text).
- `product_categories` and `customers` are read in full on every sync: the API has no "changed since" filter for them (customers can only be sorted by name, id or registration date). Guest buyers have no customer record; their details are in each order's `billing`.
- `refunds` comes from the store-wide `/refunds` list, filtered by creation time (`after`); refunds are not changed once made. The read goes one day back from the saved cursor, in case the store reads `after` in its own time zone. Stores on a WooCommerce version without `/refunds` answer 404: switch the stream off there; each order's `refunds` column still lists its refunds (id, reason, total).
- Left out for now: order notes, product reviews, tags, attributes, shipping and tax settings, and reports.
- WooCommerce itself has no rate limit on this API, but web hosts and firewalls may answer 429 or 503; these are waited out (with `Retry-After`) and retried.

## Tests

- `npm test`: the config has no problems, store address and row mapping, the sign-in (including a check with the query-string sign-in), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: a store with 360 orders (20 before the start date) with 1 to 3 line items each, 60 products of which 8 are variable with 3 variations each, 12 categories, 130 customers and 4 other users, 15 coupons and 24 refunds, served with `page`/`per_page`, `X-WP-Total`, `X-WP-TotalPages` and a Link header, `modified_after`, `after`, `dates_are_gmt`, `orderby` and `order`, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,286 rows over 8 streams), new and changed data, and an incremental sync (172 rows: 6 orders, 14 line items, 2 products, 2 variations, 2 coupons, 3 refunds, and the 12 categories and 131 customers in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from WooCommerce's own REST API reference, in the shape it documents; it was not captured from a real store.
- **Not tested against a real WooCommerce store yet**, and not yet run in the desktop app. A run with a real store may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
