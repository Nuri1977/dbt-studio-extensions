# Inlet source: Facebook Ads

A **Facebook Ads** source for [Rosetta Inlet](../core): reads ad accounts, campaigns, ad sets, ads, creatives and daily insights from Meta's Marketing API (Facebook and Instagram ads), for one or more ad accounts, into any Inlet destination.

It talks to the Graph API with Node's own `fetch`, so it bundles no Meta library. The token is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-facebook-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Facebook Ads**.

## What you need

An access token with the `ads_read` permission on the ad accounts. A **system user** token from Meta Business Settings (Users → System users → Generate new token) does not expire and is the best choice; a long-lived user token lasts 60 days.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | none | Required; see above. |
| Ad account IDs | none | Required. The numbers from Ads Manager, with or without `act_`. |
| Start date | none | Required. Insights from this day; Meta keeps insights for 37 months. |
| End date | today | |
| Days to read again | 28 | Each incremental sync reads this many days of insights before the last one again, because attribution keeps adding actions to a day for up to 28 days. |
| Days per insights request | 7 | Insights are read in windows of days; the cursor is saved after each. Smaller windows help large accounts. |
| Attribution windows | the account default | For actions and action values, for example `7d_click`, `1d_view`. |
| Custom insights | none | More insights tables: a name, a level (account, campaign, adset, ad), fields (empty for the usual ones) and breakdowns (for example `publisher_platform`, `platform_position`). |
| API version | `v26.0` | |

## Streams

| Stream | Key | Sync |
|---|---|---|
| `ad_accounts` | `id` | full refresh |
| `campaigns` | `id` | incremental on `updated_time` |
| `ad_sets` | `id` | incremental on `updated_time` |
| `ads` | `id` | incremental on `updated_time` |
| `ad_creatives` | `id` | full refresh |
| `ads_insights` | `account_id, ad_id, date_start` | incremental by day |
| `campaigns_insights` | `account_id, campaign_id, date_start` | incremental by day |
| `ads_insights_by_country` | `account_id, ad_id, country, date_start` | incremental by day |
| `ads_insights_by_age_gender` | `account_id, ad_id, age, gender, date_start` | incremental by day |

- Insights have impressions, reach, frequency, clicks, unique clicks, link clicks, spend, CPC, CPM, CTR, and `actions`, `action_values`, `cost_per_action_type`, video and ROAS lists as JSON (one entry per action type).
- Ids are text (Meta ids pass 2^53). Budgets are in the account currency's smallest unit (cents). Times are timestamps.
- Campaigns, ad sets and ads come as the Graph API lists them by default, which leaves out deleted and archived ones.
- Rate limits (Meta's codes 4, 17, 32, 613 and the 80000 range) are waited out and retried; an expired or revoked token (code 190) is reported as a settings problem.

## Limits

- Insights are read with ordinary requests in windows of days, not Meta's asynchronous report jobs. A very large account may need a smaller window.
- Some breakdowns cannot be combined with some fields (Meta's rules); a custom insights table that breaks them fails with Meta's message.

## Tests

- `npm test`: value conversion, the spec, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/facebookAdsApi.js`: ad accounts, their campaigns, adsets, ads and adcreatives edges with cursor paging and `updated_time` filtering, and the insights edge by level, day and breakdown, in the documented JSON shape) through the Inlet core into a DuckDB warehouse: check, an expired token, discover with a custom insights table, a first sync of 14 days (2,672 rows), then a campaign renamed, a new campaign and late purchases, and an incremental sync (827 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real ad account yet.** The recorded data follows Meta's documentation; a run with a real account may show fields or behaviour it does not.
