# Inlet source: TikTok Ads

A **TikTok Ads** source for [Rosetta Inlet](../core): reads advertisers, campaigns, ad groups, ads and daily campaign and ad reports of your TikTok advertiser accounts through the TikTok API for Business (Marketing API v1.3, `https://business-api.tiktok.com/open_api/v1.3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with some code in [hooks.js](hooks.js) for what a config cannot say: TikTok answers errors and rate limits inside HTTP 200 answers. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-tiktok-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → TikTok Ads**, and fill in the form.

## Signing in

A long-term access token of a developer app in the TikTok API for Business, and the advertiser IDs to read:

1. Register as a developer at business-api.tiktok.com (**My Apps** → **Become a Developer**), then **Create an App**. Give it the permissions it needs, and no more: **Ad Account Management** (to read advertisers: Read Ad Account Information), **Ads Management** (to read campaigns, ad groups and ads) and **Reporting** (the reports). This source only reads. TikTok reviews each new app before it can be used, which can take a few days.
2. When the app is approved, open its **Advertiser authorization URL** (My Apps → the app → Basic Information) while signed in to TikTok Ads Manager (or Business Center) as someone who can manage the ad accounts, and authorize the app for them. TikTok then sends an `auth_code` to the app's redirect URL.
3. Within an hour, exchange the code for a token: `POST https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/` with a JSON body of `app_id`, `secret` (both on the app's Basic Information page) and `auth_code`. The answer has `access_token`, a **long-term token that does not expire** until it is revoked, and `advertiser_ids`, the ad accounts it can reach.
4. Paste the token and the advertiser IDs you want into the form.

The token goes in the `Access-Token` header and is kept in Studio's keystore. Advertiser IDs are required: listing the authorized advertisers needs the app's secret as well, which this source does not ask for.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | A long-term access token of your developer app in the TikTok API for Business (from `/oauth2/access_token/` after an advertiser authorized the app with the Ad Account Management, Ads Management and Reporting permissions). It does not expire until it is revoked. Kept in Studio's keystore. |
| Advertiser IDs | required | The ad accounts to read, by their advertiser ID (the number in TikTok Ads Manager, also listed in `advertiser_ids` when the token was made), separated by commas. |
| Start date | 90 days ago | Reports from this day (YYYY-MM-DD, in each ad account's time zone). Empty for the last 90 days. |
| Look back (days) | `7` | On an incremental sync, read this many days of reports again, because conversions keep being attributed to a day for as long as the attribution window (7 days after a click by default). |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `advertisers` | `GET /advertiser/info/` | `advertiser_id` | full refresh |
| `campaigns` | `GET /campaign/get/` | `campaign_id` | full refresh |
| `ad_groups` | `GET /adgroup/get/` | `adgroup_id` | full refresh |
| `ads` | `GET /ad/get/` | `ad_id` | full refresh |
| `campaign_report_daily` | `GET /report/integrated/get/` (`BASIC`, `AUCTION_CAMPAIGN`, by `campaign_id` and `stat_time_day`) | `campaign_id, stat_date` | `stat_date` |
| `ad_report_daily` | `GET /report/integrated/get/` (`BASIC`, `AUCTION_AD`, by `ad_id` and `stat_time_day`) | `ad_id, stat_date` | `stat_date` |

- Campaigns, ad groups and ads are read in full on every sync, 1,000 a page (`page`, `page_size`): TikTok's `/get/` endpoints filter only by creation time, not by when something changed. `modify_time` says when each last changed. They come as TikTok lists them by default, which leaves out deleted ones.
- Reports have one row per campaign (or ad) and day: spend, impressions, clicks, CTR, CPC, CPM, reach, frequency, conversions, cost per conversion, conversion rate, video plays, 2 and 6 second views, 25/50/75/100% views, likes, comments, shares, follows and profile visits; the ad report also has the ad's name, ad group and campaign. TikTok sends the numbers as text; they are kept as numbers. Days are in each ad account's time zone. Deleted campaigns and ads are included (`STATUS_ALL`), so totals match Ads Manager.
- Reports are read per advertiser in windows of at most 30 days (TikTok's limit for daily reports) from where the read starts to today, 1,000 rows a page. Each incremental sync reads **Look back** days again (7 by default) so late conversions are picked up; rows are keyed by ID and day, so a day read again replaces the old one.
- TikTok answers errors with HTTP 200 and a `code` (0 is success), so every stream is read by a hook in `hooks.js` that checks it: code 40100 (the app was throttled; TikTok's per-minute limit asks for a pause of up to five minutes) and 5xxxx system errors are waited out (10 seconds, a minute, five minutes) and sent again; a refused or revoked token (40001, 40102, 40104, 40105) is reported as a settings problem. HTTP 429 and 5xx answers are retried too. Apps start at TikTok's Basic rate limit level (10 requests a second, 600 a minute).
- Times (`create_time`, `modify_time`, schedules) come as `YYYY-MM-DD HH:MM:SS` in UTC and are written as timestamps.
- Left out for now: ad group level reports (the ad rows add up to them), audience reports (age, gender, country), Smart+ asset group reports (`ad_id_v2`), asynchronous report tasks, and creative assets (videos and images).

## Tests

- `npm test`: the config has no problems, row and schema mapping, the report windows and filters sent, a throttled answer waited out and a refused token reported, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three advertisers (two asked for), 35 campaigns, 77 ad groups, 182 ads, daily campaign and ad reports over the last 120 days (the first advertiser's ad report windows are two pages of 1,000 rows), a refused token answered with code 40105 and one throttled answer, code 40100) through the Inlet core into a DuckDB warehouse: check, a refused token, discover, a first sync of 60 days (4,130 rows over 6 streams), a new campaign with an ad group and two ads and late conversions, and an incremental sync (809 rows: 8 days of reports again and the new campaign; the entity streams in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from TikTok's own API for Business reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real TikTok ad account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
