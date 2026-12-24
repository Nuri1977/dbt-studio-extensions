# Inlet source: Magento (Adobe Commerce)

A **Magento (Adobe Commerce)** source for [Rosetta Inlet](../core): reads orders, invoices, credit memos, shipments, customers, products, categories, customer groups, websites, store views, CMS pages and blocks, inventory sources, cart price rules and coupons of a Magento Open Source or Adobe Commerce (on-premises or on cloud infrastructure; not Adobe Commerce as a Cloud Service, which signs in through Adobe IMS) store through its own **REST API** (`https://<your store>/rest/<store code>/V1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few small template functions in [hooks.js](hooks.js): Magento writes its times in UTC without a zone (`2025-01-01 10:00:00`), so one adds the zone before they are read and one writes the `updated_at` filter in Magento's own format; one fills the parameters into Magento's error messages (`%resources`, `%1`); one reads the store address however it is pasted. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Adobe's Commerce REST reference, in the shape it documents. This source has **not been run against a real Magento store yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-magento-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Magento (Adobe Commerce)**, and fill in the form.

## Signing in

The source signs in with the **access token of an integration**, sent as `Authorization: Bearer <token>`.

1. In the Magento Admin: **System → Extensions → Integrations → Add New Integration**. Give it a name and your admin password.
2. On **API**, set **Resource Access** to **Custom** and tick the read resources of the streams you sync: **Sales → Operations → Orders** (with **Actions → View**, Invoices, Shipments and Credit Memos), **Customers → All Customers** and **Customer Groups**, **Catalog → Inventory → Products** and **Categories**, **Stores → Settings → All Stores** (websites, store views and **Test source**), **Content → Elements → Pages** and **Blocks**, **Stores → Inventory → Sources**, and **Marketing → Cart Price Rules**. (Or **All**, which can also write.)
3. **Save**, then **Activate** and **Allow**. Copy the **Access Token** (not the consumer key or secret).
4. **Magento 2.4.4 and later**: an integration's access token is meant for OAuth 1.0a signed requests, and works as a plain Bearer token only when **Stores → Configuration → Services → OAuth → Consumer Settings → Allow OAuth Access Tokens to be used as standalone Bearer tokens** is **Yes** (`bin/magento config:set oauth/consumer/enable_integration_as_bearer 1`). Adobe ships it off, because such a token does not expire until it is revoked; switch it on for this source, and keep the integration read-only. Without it Magento answers every request with *The consumer isn't authorized to access …*. Before 2.4.4 no setting is needed.

An admin token (`POST /V1/integration/admin/token`) is sent the same way and works too, but it runs out after 4 hours by default and needs two-factor sign-in, so it is no good for scheduled syncs. OAuth 1.0a signing itself is not supported.

**Test source** asks for the store configuration of each store view (`GET /V1/store/storeConfigs`), which checks the address, the store code and the token. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Store address | required | `https://shop.example.com`, or with the folder the store lives in (`https://example.com/shop`, `https://example.com/index.php` without URL rewrites). `https://` is added when missing; a pasted `/rest/...` path is dropped. |
| Access token | required | An integration's access token. Kept in Studio's keystore. |
| Store code | `default` | The store view the API answers as: it picks store-specific product, category and CMS values (names, prices per website ...). A store view's code from **Stores → All Stores**. |
| Start date | none | Read orders, invoices, credit memos, shipments, customers and products changed on or after this day (YYYY-MM-DD). Empty for all history. The other streams are always read whole. |
| Records per page | `100` | `searchCriteria[pageSize]`, 1 to 300. Magento 2.4.7 and later refuse a page larger than the store's Web API maximum page size (300 unless changed). |
| Read inventory sources | on | The `inventory_sources` stream needs the Inventory Management (MSI) modules; switch it off where they are disabled. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `orders` | `GET /V1/orders` | `entity_id` | Incremental on `updated_at` |
| `invoices` | `GET /V1/invoices` | `entity_id` | Incremental on `updated_at` |
| `credit_memos` | `GET /V1/creditmemos` | `entity_id` | Incremental on `updated_at` |
| `shipments` | `GET /V1/shipments` | `entity_id` | Incremental on `updated_at` |
| `customers` | `GET /V1/customers/search` | `id` | Incremental on `updated_at` |
| `products` | `GET /V1/products` | `id` | Incremental on `updated_at` |
| `categories` | `GET /V1/categories/list` | `id` | Full refresh |
| `customer_groups` | `GET /V1/customerGroups/search` | `id` | Full refresh |
| `websites` | `GET /V1/store/websites` | `id` | Full refresh |
| `store_views` | `GET /V1/store/storeViews` | `id` | Full refresh |
| `cms_pages` | `GET /V1/cmsPage/search` | `id` | Full refresh |
| `cms_blocks` | `GET /V1/cmsBlock/search` | `id` | Full refresh |
| `inventory_sources` (if chosen) | `GET /V1/inventory/sources` | `source_code` | Full refresh |
| `sales_rules` | `GET /V1/salesRules/search` | `rule_id` | Full refresh |
| `coupons` | `GET /V1/coupons/search` | `coupon_id` | Full refresh |

- **Paging** by `searchCriteria[currentPage]` (from 1) and `searchCriteria[pageSize]`. Magento answers a page past the end with the **last page again** instead of an empty one, so every search stream stops when it has read `total_count` records (and on a short page). Websites and store views are one plain list.
- **Incremental streams** filter with `searchCriteria[filter_groups][0][filters][0]` = `updated_at` `gteq` the saved cursor (or the start date), written as Magento's UTC `YYYY-MM-DD HH:MM:SS`, and sort by `updated_at` then `entity_id`, oldest first, so state is saved as the read goes. The record at the saved cursor is read again (`gteq`); keys deduplicate it. Magento keeps `updated_at` to the second.
- **Categories** come flat from `categories/list` (with `parent_id`, `level` and `path`, `1/2/5`), rather than as the nested tree of `GET /V1/categories`; the tree can be rebuilt from `path`.
- Each order keeps its items, billing address, payment, status history and extension attributes as JSON; `shipping_address` comes from the first shipping assignment and `payment_method` from the payment. Invoices, credit memos and shipments keep their items (and shipments their tracking numbers) as JSON. Products keep `custom_attributes` (every other attribute, as `attribute_code` and `value`), options, links, media and tier prices as JSON, with `website_ids`, `category_ids`, `qty` and `is_in_stock` taken out of the extension attributes.
- Times are timestamps with a time zone (Magento's UTC); `dob`, and cart price rules' `from_date` and `to_date`, are dates. Integer flags Magento sends as 0 and 1 (`customer_is_guest`, `email_sent`, store views' `is_active`) are booleans.
- Rate limits (HTTP 429, which a CDN or proxy in front of the store may answer; Magento documents none of its own) and 5xx answers are retried with a growing wait.
- A record changed while a long first sync pages through a stream moves to the end of the `updated_at` order and can be missed by that sync; the next incremental sync reads it.
- Left out for now: order items as their own stream (they are in `orders.items`), carts (quotes), product attributes and attribute sets, stock per source (`inventory/source-items`), tax rates and rules, reviews, sales rule conditions as columns, and B2B (companies, shared catalogs, requisition lists) and Adobe Commerce-only modules.

## Tests

- `npm test`: the config has no problems, the store address (a host, a link with a REST path, a folder), the store code, the Bearer token, error texts with their parameters filled in, Magento's zoneless UTC times and its filter format, the inventory sources choice, the `updated_at` filter (from the start date or the saved cursor, left out with neither) and sort, paging that stops by `total_count`, row mapping, **Test source** (signed in, refused token, wrong address, a second store view, bad settings), registration (13 tests), and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 640 orders, 560 invoices, 46 credit memos, 429 shipments, 430 customers, 380 products, 42 categories, 4 customer groups, 2 websites, 3 store views, 14 CMS pages, 23 CMS blocks, 3 inventory sources, 9 cart price rules and 300 coupons, with one 429 and Magento's repeated last page) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (2,497 rows over 15 streams; orders and the other incremental streams from the start date), new and changed data, and an incremental sync (5 orders, 3 invoices, 2 credit memos, 2 shipments, 4 customers and 4 products; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Adobe's own Commerce REST reference and its pages on searching and authentication, in the shape they document; it was not captured from a real store.
- **Not tested against a real Magento store yet**, and not yet run in the desktop app. A run with a real store may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
