# Inlet source: Google Ads

A **Google Ads** source for [Rosetta Inlet](../core): reads accounts, campaigns, ad groups, ads and keywords, their daily performance, and your own GAQL queries, for one or more Google Ads accounts, into any Inlet destination.

It talks to the Google Ads API (REST, `googleAds:search`) with Node's own `fetch`, so it bundles no Google library. The secrets are kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-google-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Google Ads**.

## What you need

- A **developer token** from the API Center of a Google Ads manager account (Tools → Setup → API Center). A token with test access reads test accounts only; basic access reads real ones.
- A Google Cloud **OAuth client** (client ID and secret) in a project with the Google Ads API switched on.
- A **refresh token** for a Google user who can see the accounts, with the `https://www.googleapis.com/auth/adwords` scope.
- When that user reaches the accounts through a manager account: the manager's ID as **Manager account ID** (sent as `login-customer-id`).

## Settings

| Field | Default | Notes |
|---|---|---|
| Developer token, OAuth client ID and secret, refresh token | none | Required; see above. |
| Customer IDs | every reachable account | Like `123-456-7890`. Empty reads every account the user reaches directly, except manager accounts. |
| Manager account ID | none | See above. |
| Start date | none | Required. Reports from this day. |
| End date | today | |
| Days to read again | 14 | Each incremental sync reads this many days before the last one again, because clicks and costs settle and conversions come in late. |
| Days per request | 30 | Reports are read in windows of days; the cursor is saved after each. |
| Custom queries | none | More tables: a name, a GAQL query and, for keeping the latest row, the key columns. With `segments.date` in the SELECT, the table is read by day and can be incremental. Leave `segments.date` out of WHERE (the dates come from the settings) and leave out ORDER BY and LIMIT. |
| API version | `v26` | |

## Streams

| Stream | From | Key | Sync |
|---|---|---|---|
| `accounts` | `customer` | `customer_id` | full refresh |
| `campaigns` | `campaign` | `customer_id, campaign_id` | full refresh |
| `ad_groups` | `ad_group` | `customer_id, ad_group_id` | full refresh |
| `ads` | `ad_group_ad` | `customer_id, ad_group_id, ad_group_ad_ad_id` | full refresh |
| `keywords` | `ad_group_criterion` (keywords) | `customer_id, ad_group_id, ad_group_criterion_criterion_id` | full refresh |
| `campaign_stats_daily` | `campaign` by `segments.date` | `customer_id, campaign_id, date` | incremental by day |
| `ad_group_stats_daily` | `ad_group` by day | `customer_id, ad_group_id, date` | incremental by day |
| `ad_stats_daily` | `ad_group_ad` by day | `customer_id, ad_group_id, ad_group_ad_ad_id, date` | incremental by day |
| `keyword_stats_daily` | `keyword_view` by day | `customer_id, ad_group_id, ad_group_criterion_criterion_id, date` | incremental by day |

- The daily streams have impressions, clicks, `cost_micros` (cost in millionths of the account currency), conversions, conversion value, all conversions, interactions, video views, CTR and average CPC.
- Column names: `metrics.clicks` becomes `clicks`, `segments.date` becomes `date`, `campaign.id` becomes `campaign_id`, `ad_group_ad.ad.id` becomes `ad_group_ad_ad_id`. Every row has `customer_id`.
- Google sends 64-bit numbers as text; they are written as whole numbers. Lists (final URLs) are JSON.
- The types of a custom query's fields come from the API's field service (`googleAdsFields:search`), so custom metrics and segments get the right column types.
- Days are the accounts' own days (each account's time zone).

## Tests

- `npm test`: field names, GAQL checks, types, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/googleAdsApi.js`: Google's token endpoint, `listAccessibleCustomers`, `googleAds:search` answering this connector's GAQL in the documented JSON shape, and the field service; two client accounts and a manager account) through the Inlet core into a DuckDB warehouse: check, a revoked refresh token, discover with a custom search-terms query, a first sync of 14 days (2,954 rows), then late conversions and a new campaign, and an incremental sync of the last 3 days again (998 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Google Ads account yet.** The recorded data follows Google's documentation; a run with a real account may show fields or behaviour it does not.
