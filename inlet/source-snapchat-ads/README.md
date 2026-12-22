# Inlet source: Snapchat Ads

A **Snapchat Ads** source for [Rosetta Inlet](../core): reads organizations, ad accounts, campaigns, ad squads, ads, creatives and daily campaign and ad stats of your Snapchat ad accounts through Snapchat's Marketing API (`https://adsapi.snapchat.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with some code in [hooks.js](hooks.js) for what a config cannot say: Snapchat wants the stats' day boundaries in each ad account's own time zone, with that zone's offset on each day. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-snapchat-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Snapchat Ads**, and fill in the form.

## Signing in

An OAuth app in Snapchat's Business Manager and a refresh token:

1. In Business Manager (business.snapchat.com), open **Business Details** and make an **OAuth app** (an organization admin can do this). Give it a redirect URL you control. Snapchat shows the **client ID** and **client secret**; copy the secret then, it is shown once.
2. Authorize the app with the scope `snapchat-marketing-api`: open `https://accounts.snapchat.com/login/oauth2/authorize?client_id=…&redirect_uri=…&response_type=code&scope=snapchat-marketing-api` while signed in as a member with a role on the ad accounts (a reporting role is enough), and approve. Snapchat sends a `code` to the redirect URL.
3. Exchange the code for tokens: `POST https://accounts.snapchat.com/login/oauth2/access_token` with the form fields `grant_type=authorization_code`, `code`, `client_id`, `client_secret` and `redirect_uri`. The answer has an `access_token` (an hour) and a `refresh_token`.
4. Paste the client ID, client secret and refresh token into the form.

Each sync asks the same token endpoint for a new access token with `grant_type=refresh_token`. Snapchat's documentation shows the same refresh token coming back, so the source uses the pasted one as is. The secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The OAuth client ID of your app in Snapchat's Business Manager (Business Details → OAuth apps). |
| Client secret | required | The OAuth client secret of the same app, shown once when the app is made. Kept in Studio's keystore. |
| Refresh token | required | From authorizing the app with the scope `snapchat-marketing-api` as a member with access to the ad accounts. Kept in Studio's keystore. |
| Ad accounts | none | Only these ad accounts, by their ID (the UUID in Ads Manager), separated by commas. Empty for every ad account the member can see. |
| Start date | 90 days ago | Stats from this day (YYYY-MM-DD, in each ad account's time zone). Empty for the last 90 days. |
| Look back (days) | `28` | On an incremental sync, read this many days of stats again, because conversions keep being added to a day for as long as the attribution window (28 days after a swipe by default). |
| Swipe attribution window | `28_DAY` | How long after a swipe up a conversion counts for an ad: `1_DAY`, `7_DAY` or `28_DAY`. |
| View attribution window | `1_DAY` | How long after an ad was seen (without a swipe) a conversion counts for it: `none`, `1_HOUR`, `3_HOUR`, `6_HOUR`, `1_DAY` or `7_DAY`. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `organizations` | `GET /me/organizations` | `id` | full refresh |
| `ad_accounts` | `GET /organizations/{id}/adaccounts` | `id` | full refresh |
| `campaigns` | `GET /adaccounts/{id}/campaigns` | `id` | full refresh |
| `ad_squads` | `GET /adaccounts/{id}/adsquads` | `id` | full refresh |
| `ads` | `GET /adaccounts/{id}/ads` | `id` | full refresh |
| `creatives` | `GET /adaccounts/{id}/creatives` | `id` | full refresh |
| `campaign_stats_daily` | `GET /adaccounts/{id}/stats` (`granularity=DAY`, `breakdown=campaign`) | `campaign_id, date` | `date` |
| `ad_stats_daily` | `GET /adaccounts/{id}/stats` (`granularity=DAY`, `breakdown=ad`) | `ad_id, date` | `date` |

- Organizations, ad accounts, campaigns, ad squads, ads and creatives are read in full on every sync: Snapchat's list endpoints have no "changed since" filter. `updated_at` says when each last changed. Lists are paged by Snapchat's cursor (`paging.next_link`), 1,000 a page. Each record comes out of Snapchat's envelope (`{ "campaigns": [{ "sub_request_status": "SUCCESS", "campaign": {…} }] }`). Budgets and bids keep Snapchat's micro-currency (`daily_budget_micro`: 1,000,000 is one unit of the account's currency).
- Stats have one row per campaign (or ad) and day with any activity: impressions, swipes, spend, video views, screen time, video quartiles and completions, and pixel conversions (purchases and their value, add to cart, start checkout, sign ups, page views, view content, app opens, searches), counted with the attribution windows in the settings. Spend and purchase value are turned from micro-currency into the account's currency. `start_time` and `end_time` are the day's boundaries in the account's time zone; `date` is that day.
- Stats are read per ad account in windows of at most 31 days, from where the read starts up to the start of today in the account's time zone (today is still being counted, and is read on a later sync), 200 entities a page (Snapchat's limit for stats), with `omit_empty=true`; days whose metrics are all zero are left out. Each incremental sync reads **Look back** days again (28 by default) so late conversions are picked up; rows are keyed by ID and day, so a day read again replaces the old one. Snapchat finalizes delivery metrics 48 hours after a day ends.
- The day boundaries (`start_time=2026-12-01T00:00:00.000-08:00`) are midnights of the account's time zone with that day's offset, summer time included, worked out with Node's own time zone data.
- Rate limits (HTTP 429) and 5xx answers are waited out and retried; an error inside a stats answer (`sub_request_status` not `SUCCESS`) stops the stream with Snapchat's reason.
- Left out for now: ad squad stats (only on Snapchat's per-campaign stats endpoint; the ad rows add up to them), hourly and lifetime stats, audience insights and demographic breakdowns, SKAdNetwork and custom conversion metrics, asynchronous stats reports, media files, audience segments, pixels and catalogs.

## Tests

- `npm test`: the config has no problems, the time zone midnights (summer time starting and ending, a half-hour offset), row and schema mapping, the stats windows, pages and query sent, days without activity left out, an error inside a stats answer reported, the check helpers, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Snapchat's token endpoint, one organization with three ad accounts (Los Angeles, Berlin and UTC time; the third not asked for), 40 campaigns, 98 ad squads, 1,092 ads (1,050 in one account, two pages of 1,000), 422 creatives, daily stats of the delivering campaigns and ads (the first account's ad stats are two pages of 200 entities a window), one 429) through the Inlet core into a DuckDB warehouse: check, a refused refresh token, discover, a first sync of 59 days (15,689 rows over 8 streams), a new campaign with an ad squad and two ads and late purchases, and an incremental sync (8,557 rows: 29 days of stats again and the new campaign; the entity streams in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)). The day counts can differ by one between the two accounts for a few hours a day, since each account's days are in its own time zone; the test works its expected counts out from that.
- The recorded data was written from Snapchat's own Marketing API reference, in the shape it documents; it was not captured from a real account. Snapchat's reference shows no example of a daily stats answer with a breakdown; the recording nests each entity's `timeseries` under `breakdown_stats`, as its other stats answers do.
- **Not tested against a real Snapchat ad account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
