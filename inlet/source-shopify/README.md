# Inlet source: Shopify

A **Shopify** source for [Rosetta Inlet](../core): reads orders and their line items, products and their variants, customers, collections and locations of a Shopify store into any Inlet destination.

It talks to Shopify's GraphQL Admin API (`https://<store>.myshopify.com/admin/api/2026-10/graphql.json`) with Node's own `fetch`, so it bundles no Shopify library. The token is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-shopify-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Shopify**.

## Signing in

The app needs the scopes `read_orders`, `read_products`, `read_customers` and `read_locations` (and `read_all_orders` for orders older than 60 days).

- **Admin API access token**: a custom app's Admin API token (`shpat_...`), for stores that still have a custom app made in the Shopify admin.
- **App client credentials**: an app made in the Shopify **Dev Dashboard** and installed on the store: its client ID and secret. Inlet gets a token from the store with them (tokens last a day) and gets a new one when it runs out.

Names, emails, phones and addresses are **protected customer data** in Shopify: the app needs that access, or switch off **Read customer details** and those columns are left out.

## Settings

| Field | Default | Notes |
|---|---|---|
| Store | | `rosetta-shop` or `rosetta-shop.myshopify.com`. |
| Sign in with | Admin API access token | As above. |
| Start date | all | Only records updated on or after this day. |
| Read customer details | on | As above. |
| API version | 2026-10 | The Admin API version (Shopify releases one each quarter and keeps each for a year). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| orders | id | updated_at | Totals as numbers in the shop's currency, financial and fulfillment status, tags, customer id; email, phone and addresses with customer details on. |
| order_line_items | id | order_updated_at | Each order's line items with quantities and prices; read again whenever their order changes. |
| products | id | updated_at | Status, vendor, type, tags, inventory, price range. |
| product_variants | id | product_updated_at | Each product's variants with SKU, price, stock, options; read again whenever their product changes. |
| customers | id | updated_at | Orders count, amount spent, state, tags; names, email, phone, address with customer details on. |
| collections | id | updated_at | Smart collections with their rules as JSON. |
| locations | id | full refresh | |

Ids are Shopify's global ids (`gid://shopify/Order/123`); `legacy_id` is the number the admin shows. Lists are read sorted by update time, oldest first, so a checkpoint is saved every 1,000 records. An incremental read asks for `updated_at >=` the saved time, so the records of that second are read again and kept once by `id`.

## Limits

- Each query stays under Shopify's cost limit of 1,000 points, so orders are read 50 at a time and orders with line items 10 at a time (an order with more line items gets them in a second call). A store's rate limit answers (`THROTTLED`) are waited out.
- Deleted products and customers are not returned by the API, so they stay in the destination until a full refresh.
- This version does not use bulk operations, so a store with hundreds of thousands of orders takes a while on the first sync.
- Refunds, transactions, fulfillments, inventory levels, discounts and metafields are not read in this version.

## Tests

- `npm test`: the store address, the spec, a check and discover with customer details off, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/shopifyApi.js`: the client credentials token endpoint, and the GraphQL Admin API answering orders, products, customers, collections and locations in the documented shape, with cursor paging, `sortKey: UPDATED_AT`, the `updated_at:>=` search, nested line items and variants past their first page, one `THROTTLED` answer and a refusal for queries over the cost limit) through the Inlet core into a DuckDB warehouse: sign-in, a refused token, discover, a first sync (4,239 records), then 5 new orders, 2 refunded, a product edited, 4 customers new or changed and the token expired, and an incremental sync (115 records). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Shopify store yet.** The recorded responses follow Shopify's documentation but the GraphQL queries were not run against Shopify's own schema; a real store may refuse a field or show behaviour the recording does not.
