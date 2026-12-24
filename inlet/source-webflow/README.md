# Inlet source: Webflow

A **Webflow** source for [Rosetta Inlet](../core): reads sites, pages, components, CMS collections, their fields and items, assets, forms, form submissions and webhooks of your Webflow sites, and, if you choose, ecommerce products, SKUs and orders, through the **Webflow Data API v2** (`https://api.webflow.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Webflow's API reference, in the shape it documents. This source has **not been run against a real Webflow site yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-webflow-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Webflow**, and fill in the form.

## Signing in

The source signs in with a **site token**, sent as a bearer token.

1. In Webflow, open the site's **Site settings → Apps & integrations → API access → Generate API token**.
2. Give it **read** access to **Sites**, **Pages**, **Components**, **CMS**, **Assets** and **Forms**, and to **Ecommerce** if you read the ecommerce streams. Read access is all it needs.
3. Copy the token at once: Webflow shows it only once.

A site token reads only its own site. To read several sites with one connection, use a token that can see them all (a workspace token or an OAuth app token with the same read scopes), or make one connection per site. **Test source** lists the sites (`GET /sites`) and names the ones the token can see. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. |
| Site IDs | none | Only read these sites, by ID, separated by commas (**Site settings → General**). Empty for every site the token can see. |
| Start date | none | Read CMS items changed, and form submissions sent, on or after this day (YYYY-MM-DD). Empty for all history. The other streams are always read whole. |
| Read ecommerce | off | Adds `products`, `product_skus` and `orders`. Every site read must be on an Ecommerce plan; pick the store's site with **Site IDs** if others are not. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `sites` | `GET /sites` | `id` | Full refresh |
| `pages` | `GET /sites/{site_id}/pages` | `id` | Full refresh |
| `components` | `GET /sites/{site_id}/components` | `site_id`, `id` | Full refresh |
| `collections` | `GET /sites/{site_id}/collections` | `id` | Full refresh |
| `collection_fields` | `GET /collections/{collection_id}` (its `fields`) | `collection_id`, `id` | Full refresh |
| `collection_items` | `GET /collections/{collection_id}/items` | `id` | Incremental on `last_updated` |
| `assets` | `GET /sites/{site_id}/assets` | `id` | Full refresh |
| `forms` | `GET /sites/{site_id}/forms` | `id` | Full refresh |
| `form_submissions` | `GET /sites/{site_id}/form_submissions` | `id` | Incremental on `date_submitted` |
| `webhooks` | `GET /sites/{site_id}/webhooks` | `id` | Full refresh |
| `products` (if chosen) | `GET /sites/{site_id}/products` | `id` | Full refresh |
| `product_skus` (if chosen) | the `skus` of each product in the same list | `id` | Full refresh |
| `orders` (if chosen) | `GET /sites/{site_id}/orders` | `order_id` | Full refresh |

- **Paging** by `offset` and `limit=100` (Webflow's most) wherever Webflow pages; sites and collections come in one answer.
- **CMS items** are the staged items (drafts and archived items too, with `is_draft` and `is_archived`), in the site's primary locale. `name` and `slug` are columns, and every field is kept in `field_data` (JSON, keyed by field slug); `collection_fields` says what each slug is. Webflow's list has no stable filter on the time an item changed in its current API version, so each sync reads every item and keeps those changed since the saved cursor (or the start date); on a large CMS that is one request per 100 items each time.
- **Form submissions** are listed per site, so submissions of a deleted form are kept (with no `form_id`). The submitted values are in `form_response` (JSON). They are read the same way as CMS items, keeping those sent since the saved cursor.
- Prices and paid amounts are in the currency's smallest unit (cents), as Webflow gives them, with the currency in the `*_unit` column.
- Times are timestamps with a time zone.
- Rate limits (HTTP 429, with Webflow's `Retry-After`) are retried after the wait Webflow asks for. Webflow's limit is per token (60 to 120 requests a minute, by plan), so a first sync of a large site takes a while.
- Left out for now: Webflow's User Accounts (Webflow removed them, and their API, in January 2026), page content (DOM) and custom code, comments, site activity logs (Enterprise), live (published) items and secondary locales, inventory.

## Tests

- `npm test`: the config has no problems, the token, Webflow's error text, the site choice, the ecommerce choice, paging (offset, and for CMS items and form submissions by the size of Webflow's page), the start date and saved cursor for CMS items and form submissions, row mapping, **Test source** (sites, a refused token, no token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 sites (2 picked), 173 pages, 18 components, 6 collections, 400 CMS items, 152 assets, 292 form submissions, 38 products with 68 SKUs and 152 orders, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,234 rows over 13 streams), new and changed data, and an incremental sync (6 CMS items and 5 form submissions; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Webflow's own API reference, in the shape it documents; it was not captured from a real site.
- **Not tested against a real Webflow site yet**, and not yet run in the desktop app. A run with a real site may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
