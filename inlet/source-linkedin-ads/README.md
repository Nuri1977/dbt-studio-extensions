# Inlet source: LinkedIn Ads

A **LinkedIn Ads** source for [Rosetta Inlet](../core): reads ad accounts, campaign groups, campaigns, creatives and daily campaign and creative analytics of your LinkedIn ad accounts through LinkedIn's Marketing API (the versioned REST API, `https://api.linkedin.com/rest`, version `202611` by default, Rest.li protocol 2.0).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with two small template functions in [hooks.js](hooks.js) for LinkedIn's Rest.li date syntax. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-linkedin-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → LinkedIn Ads**, and fill in the form.

## Signing in

Reading ads needs an app with access to LinkedIn's **Advertising API** (a Marketing Developer Platform product), which LinkedIn reviews before it grants it:

1. Make an app in the LinkedIn Developer Portal (linkedin.com/developers/apps → **Create app**), tied to your company's LinkedIn Page, and have a Page admin verify it.
2. On the app's **Products** tab, request **Advertising API** and fill in LinkedIn's access form. Until LinkedIn approves it, the app has no ads scopes.
3. Once approved, the app can ask for the scopes `r_ads` (read ad accounts, campaigns, creatives) and `r_ads_reporting` (read analytics). Those two are all this source needs; it never asks for `rw_ads`.
4. The member who authorizes the app needs a role on each ad account in Campaign Manager (**VIEWER** is enough).

Two ways, picked with **Sign in with**:

- `oauth`: the app's client ID and secret (the app's **Auth** tab) and a refresh token from authorizing the app with `r_ads r_ads_reporting` (LinkedIn's 3-legged OAuth flow). LinkedIn gives programmatic refresh tokens to approved Marketing Developer Platform apps; a refresh token lasts a year from that authorization (refreshing does not extend it), and LinkedIn returns the same refresh token when it is used, so the source uses it as is and asks `https://www.linkedin.com/oauth/v2/accessToken` for a new access token each sync. After a year, authorize again and paste the new refresh token.
- `access_token`: a member access token with the same two scopes (for example from the Developer Portal's token generator). It lasts 60 days.

The secret, refresh token and access token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | required | `oauth` (client ID, client secret and refresh token) or `access_token`; see above. |
| Client ID | required for oauth | From your app in the LinkedIn Developer Portal (linkedin.com/developers/apps → your app → Auth). |
| Client secret | required for oauth | From the same Auth page. Kept in Studio's keystore. |
| Refresh token | required for oauth | From authorizing the app with the scopes `r_ads` and `r_ads_reporting`; it lasts a year from that authorization. Kept in Studio's keystore. |
| Access token | required for access_token | A member access token with the scopes `r_ads` and `r_ads_reporting`; it lasts 60 days. Kept in Studio's keystore. |
| Ad accounts | none | Only these ad accounts, by their ID (the number in Campaign Manager), separated by commas. Empty for every ad account the member can see. |
| Start date | six months ago | Analytics from this day (YYYY-MM-DD). LinkedIn keeps daily analytics for about six months, so an earlier day (or an empty field) starts six months ago. |
| Look back (days) | `30` | On an incremental sync, read this many days of analytics again, because conversions keep being added to a day for as long as the conversion window (30 days after a click by default). |
| API version | `202611` | The Marketing API version (YYYYMM) sent in the `LinkedIn-Version` header. LinkedIn supports each version for at least a year; change it when LinkedIn retires this one. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `ad_accounts` | `GET /adAccounts?q=search` | `id` | full refresh |
| `campaign_groups` | `GET /adAccounts/{id}/adCampaignGroups?q=search` | `id` | full refresh |
| `campaigns` | `GET /adAccounts/{id}/adCampaigns?q=search` | `id` | full refresh |
| `creatives` | `GET /adAccounts/{id}/creatives?q=criteria` | `id` | full refresh |
| `ad_analytics_by_campaign` | `GET /adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY` | `campaign_id, date` | `date` |
| `ad_analytics_by_creative` | `GET /adAnalytics?q=analytics&pivot=CREATIVE&timeGranularity=DAILY` | `creative_id, date` | `date` |

- Ad accounts, campaign groups, campaigns and creatives are read in full on every sync: LinkedIn's search finders have no "changed since" filter. `last_modified_at` says when each last changed. Groups and campaigns are asked for in every status (draft, archived, canceled and removed ones included); creatives as the criteria finder lists them. Search finders are paged with `pageSize` (1,000; 100 for creatives) and `pageToken`.
- Analytics have one row per campaign (or creative) and day with activity: impressions, clicks, landing page clicks, cost in the account currency and in US dollars, engagements, reactions, comments, shares, follows, website conversions (post-click and post-view), conversion value, lead form opens and leads, video views and completions (18 metrics, LinkedIn's limit is 20 fields with the date and pivot). IDs come from the URNs (`urn:li:sponsoredCampaign:123` → `123`); the creative URN is kept in `creatives.urn`.
- Analytics are read per ad account (`accounts=List(urn:li:sponsoredAccount:…)`) in windows of 14 days from where the read starts to today; LinkedIn does not page analytics and answers at most 15,000 rows a request, which 14 days keeps clear of for accounts with up to about a thousand active creatives. Each incremental sync reads **Look back** days again (30 by default) so late conversions are picked up; rows are keyed by ID and day, so a day read again replaces the old one.
- Rest.li values (`List(…)`, `(start:(year:2025,month:1,day:31),…)`) go into the address as LinkedIn writes them, with URNs encoded (`urn%3Ali%3AsponsoredAccount%3A123`), and the `LinkedIn-Version` and `X-Restli-Protocol-Version: 2.0.0` headers go with every request.
- Rate limits (HTTP 429, LinkedIn's daily application and member limits) are waited out and retried. Analytics count against a limit of 45 million metric values per five minutes; this source's requests stay far below it.
- Left out for now: demographic pivots (job title, company, country; LinkedIn keeps those two years with a 24 to 48 hour delay), campaign group and account level analytics (the campaign rows add up to them), conversion and lead form definitions, and lead form responses.

## Tests

- `npm test`: the config has no problems, the Rest.li date hooks, row and schema mapping, the exact addresses sent (Rest.li syntax not encoded, URNs encoded, windows of 14 days, the version header), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: LinkedIn's token endpoint, three ad accounts (one canceled and not asked for), 6 campaign groups, 19 campaigns, 254 creatives (230 in one account, three pages of 100), daily analytics by campaign and creative over the last 120 days, and one 429) through the Inlet core into a DuckDB warehouse: check, a refused refresh token, discover, a first sync of 60 days (3,694 rows over 6 streams), a new campaign with two creatives and late conversions, and an incremental sync (2,047 rows: 31 days of analytics again and the new campaign; the entity streams in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from LinkedIn's own Marketing API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real LinkedIn ad account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
