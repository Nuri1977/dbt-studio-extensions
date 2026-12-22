# Inlet source: Pinterest Ads

A **Pinterest Ads** source for [Rosetta Inlet](../core): reads ad accounts, campaigns, ad groups, ads and daily ad account, campaign, ad group and ad analytics of your Pinterest ad accounts through the Pinterest API v5 (`https://api.pinterest.com/v5`, written against Pinterest's REST API reference 5.32).

> **Tested on sample data only.** This source has been tested against a local emulator that answers with sample data in the shape Pinterest's API reference documents. It has **not been run against a real Pinterest ad account yet**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few hooks in [hooks.js](hooks.js): the sign-in with a refresh token (Pinterest replaces the refresh token on every refresh), and the campaign, ad group and ad analytics, which Pinterest answers for at most 250 IDs a request. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pinterest-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pinterest Ads**, and fill in the form.

## Signing in

1. Make an app in Pinterest's developer portal (developers.pinterest.com → **My apps** → **Connect app**). New apps start with Trial access; reading your own ad accounts works with it, and Pinterest reviews apps for Standard access.
2. Have a user with access to the ad accounts (owner, admin, analyst or a Business access role) authorize the app with the scopes `ads:read` and `user_accounts:read` (Pinterest's OAuth flow), and exchange the code at `POST /v5/oauth/token` for an access token and a refresh token.

Two ways, picked with **Sign in with**:

- `oauth`: the app's App ID and secret key, and the refresh token (it starts with `pinr`). The source asks `https://api.pinterest.com/v5/oauth/token` for an access token, with the App ID and secret as Basic auth. Pinterest answers every refresh with a new access token (30 days) and a new **continuous refresh token**, which lasts 60 days from that refresh and can be refreshed again and again; the old one should not be used again. So the source keeps the newest refresh token in Studio's keystore and uses it on the next sync. As long as a sync runs at least every 60 days the sign-in keeps working; otherwise authorize the app again and paste the new refresh token (pasting a new one starts again from it). Apps made before 25 September 2025 must ask for a continuous refresh token (`continuous_refresh=true` when exchanging the code); Pinterest no longer gives the old 365-day kind.
- `access_token`: an access token (it starts with `pina`) with the same scopes. It lasts 30 days; then paste a new one.

The secret key, refresh tokens and access token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | required | `oauth` (App ID, secret key and refresh token) or `access_token`; see above. |
| App ID | required for oauth | From your app in Pinterest's developer portal. |
| App secret key | required for oauth | From the same page. Kept in Studio's keystore. |
| Refresh token | required for oauth | From authorizing the app with `ads:read` and `user_accounts:read`. Kept in Studio's keystore; the source keeps Pinterest's newer ones there too. |
| Access token | required for access_token | Lasts 30 days. Kept in Studio's keystore. |
| Ad accounts | none | Only these ad accounts, by their ID, separated by commas. Empty for every ad account the user can see, shared ones included. |
| Start date | 89 days ago | Analytics from this day (YYYY-MM-DD, UTC). Pinterest's analytics endpoints go back at most 90 days, so an earlier day (or an empty field) starts 89 days ago. |
| Look back (days) | `30` | On an incremental sync, read this many days of analytics again, because conversions keep being added to the day of the ad action for as long as the attribution window. |
| Click / engagement / view attribution window (days) | `30` / `30` / `1` | Pinterest's attribution windows for Pinterest Tag conversions (0, 1, 7, 14, 30 or 60 days), as in Ads Manager. |
| Report conversions on | `TIME_OF_AD_ACTION` | The day of the click or view, or `TIME_OF_CONVERSION`, the day of the conversion. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `ad_accounts` | `GET /ad_accounts` | `id` | full refresh |
| `campaigns` | `GET /ad_accounts/{id}/campaigns` | `id` | full refresh |
| `ad_groups` | `GET /ad_accounts/{id}/ad_groups` | `id` | full refresh |
| `ads` | `GET /ad_accounts/{id}/ads` | `id` | full refresh |
| `ad_account_analytics_daily` | `GET /ad_accounts/{id}/analytics` | `ad_account_id, date` | `date` |
| `campaign_analytics_daily` | `GET /ad_accounts/{id}/campaigns/analytics` | `campaign_id, date` | `date` |
| `ad_group_analytics_daily` | `GET /ad_accounts/{id}/ad_groups/analytics` | `ad_group_id, date` | `date` |
| `ad_analytics_daily` | `GET /ad_accounts/{id}/ads/analytics` | `ad_id, date` | `date` |

- Ad accounts, campaigns, ad groups and ads are read in full on every sync: Pinterest's lists have no "changed since" filter; `updated_time` says when each last changed. Campaigns, ad groups and ads are asked for as active, paused, archived and draft (`entity_statuses`), 250 a page, paged with `bookmark`. IDs are kept as text, as Pinterest sends them. Budgets, caps and bids come in micro-units of the account's currency and are written as amounts (`25000000` → `25`).
- Analytics have one row per account, campaign, ad group or ad and day with data (`granularity=DAY`, UTC): spend, impressions (paid and earned), clicks (paid and earned Pin clicks, outbound clicks), CTR, CPC, CPM, engagements and saves (paid and earned), conversions, checkouts and checkout value, page visits, sign-ups, leads, add-to-carts, web sessions and video views (3-second, MRC, completed). Amounts are in the account's currency (Pinterest's `*_IN_MICRO_DOLLAR` columns are micro-units of it); the `currency` column says which. Video metrics are empty where Pinterest sends none.
- Pinterest wants the campaign, ad group or ad IDs with these reports, at most 250 a request, so each sync lists the account's active, paused and archived ones (drafts never ran) and asks 250 IDs at a time; ad group and ad rows get their campaign (and ad group) from that list. Pinterest's analytics go back at most 90 days and a request may span 90 days, so one request per 250 IDs covers from where the read starts to today.
- Each incremental sync reads **Look back** days again (30 by default) so late conversions are picked up; rows are keyed by ID and day, so a day read again replaces the old one. Data older than 90 days stays in the warehouse but is never read again.
- Rate limits (HTTP 429) are waited out (Retry-After) and retried.
- Left out for now: hourly, weekly and monthly granularity; targeting analytics (by age, gender, location, interest) and product group analytics; the asynchronous report endpoints (which can go further back); keywords, audiences, conversion tags, catalogs and organic Pin and board analytics.

## Tests

- `npm test`: the config has no problems, the hooks (micro-units, the sign-in with Basic auth and the newest refresh token kept), row mapping, the exact requests sent (90-day limit, 250 IDs a request as repeated parameters, columns, attribution windows), registration, and `tests/recorded.test.js`: a full run against a local emulator with **sample data** (`tests/recorded/`: Pinterest's token endpoint, three ad accounts (one shared and not asked for), 9 campaigns, 15 ad groups, 279 ads (270 in one account, two pages of 250), daily analytics over the last 120 days, and one 429) through the Inlet core into a DuckDB warehouse: check, a refused refresh token, discover, a first sync of 60 days (3,780 rows over 8 streams), a new ad and late conversions, and an incremental sync with the newest refresh token (1,926 rows: 31 days of analytics again and the new ad; the entity streams in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The sample data was written from Pinterest's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Pinterest ad account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the sample data does not (for one, whether Pinterest wants repeated or comma-separated ID parameters; the reference describes repeated ones, which is what this source sends). See [TESTING.md](../../TESTING.md) to test it.
