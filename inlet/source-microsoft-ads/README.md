# Inlet source: Microsoft Advertising

A **Microsoft Advertising** source for [Rosetta Inlet](../core): reads accounts, campaigns, ad groups, ads, keywords and daily campaign, ad group, ad and keyword performance reports of your Microsoft Advertising accounts through the Bing Ads API v13, with its REST (JSON) endpoints: Customer Management (`https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13`), Campaign Management (`https://campaign.api.bingads.microsoft.com/CampaignManagement/v13`) and Reporting (`https://reporting.api.bingads.microsoft.com/Reporting/v13`). Microsoft supports the older SOAP endpoints until January 31, 2027 and points new work at REST.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with code in [hooks.js](hooks.js) for what a config cannot say: a sign-in that keeps the newest refresh token, the API's POST calls that walk from accounts to campaigns, ad groups, ads and keywords, and the asynchronous reports (submit, poll, download a zipped CSV). It talks to the API with Node's own `fetch` and unzips with Node's own `zlib`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-microsoft-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Microsoft Advertising**, and fill in the form.

## Signing in

Three things: an app registration in Microsoft Entra ID (for OAuth), a developer token, and a refresh token of a Microsoft Advertising user.

1. **Developer token**: sign in to the Microsoft Advertising Developer Portal (developers.ads.microsoft.com) as a Super Admin of the account and request a token on the **Account** tab. A universal token works for any account the authorizing user can reach.
2. **App registration**: in the Azure portal, **App registrations → New registration**. Pick account types that include personal Microsoft accounts and work accounts (Microsoft suggests the `common` tenant), and add a redirect URI. A desktop or mobile ("public client") app needs no secret; a web app gets a client secret under **Certificates & secrets**.
3. **Refresh token**: have a Microsoft Advertising user who can reach the accounts open `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=…&response_type=code&redirect_uri=…&scope=https%3A%2F%2Fads.microsoft.com%2Fmsads.manage%20offline_access`, sign in and consent (Microsoft Advertising asks for multi-factor sign-in), then exchange the `code` at `https://login.microsoftonline.com/common/oauth2/v2.0/token` (`grant_type=authorization_code`, `client_id`, `code`, `redirect_uri`, the same `scope`, and `client_secret` for a web app). The answer has a `refresh_token`.
4. Paste the client ID (and secret, for a web app), the refresh token, the developer token and the **customer ID** (the `cid` in the web app's address) into the form.

Each sync asks the token endpoint for an access token with the refresh token and the scope `https://ads.microsoft.com/msads.manage offline_access`. Microsoft may answer with a new refresh token and asks apps to keep it in place of the old one, so the source keeps the newest one in Studio's keystore (under a name made from the client ID and the pasted token) and uses it on the next sync; pasting a new refresh token starts again from that one. Microsoft gives refresh tokens no fixed lifetime (for public clients typically 90 days without use) and can invalidate them, for example when the user changes their password; then authorize again and paste the new one. The client secret, refresh token and developer token are kept in Studio's keystore.

Every call sends `Authorization: Bearer …`, `DeveloperToken` and `CustomerId`, and calls about one account `CustomerAccountId`.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The application (client) ID of your app in the Azure portal (App registrations), the app the user authorized. |
| Client secret | none | Only for a web app: a client secret of the same app registration. Leave empty for a desktop or mobile app. Kept in Studio's keystore. |
| Tenant | `common` | The Microsoft identity platform tenant for the sign-in. Microsoft suggests `common`. |
| Refresh token | required | From a Microsoft Advertising user authorizing the app with the scopes `https://ads.microsoft.com/msads.manage` and `offline_access`. Microsoft may replace it on use; the source keeps the newest one. Kept in Studio's keystore. |
| Developer token | required | Your Microsoft Advertising developer token (Developer Portal → Account). Kept in Studio's keystore. |
| Customer ID | required | The manager account (customer) ID that holds the ad accounts: the `cid` number in the address of the Microsoft Advertising web app. |
| Account IDs | none | Only these ad accounts, by their account ID (the `aid` number in the web app's address, not the account number like F1100001), separated by commas. Empty for every account of the customer. |
| Start date | 90 days ago | Reports from this day (YYYY-MM-DD). Empty for the last 90 days. |
| Look back (days) | `30` | On an incremental sync, read this many days of reports again, because conversions keep being added to a day for as long as the conversion window (30 days by default). |

## Streams

| Stream | Endpoint (POST) | Key | Incremental cursor |
|---|---|---|---|
| `accounts` | `AccountsInfo/Query`, `Account/Query` | `id` | full refresh |
| `campaigns` | `Campaigns/QueryByAccountId` | `id` | full refresh |
| `ad_groups` | `AdGroups/QueryByCampaignId` | `id` | full refresh |
| `ads` | `Ads/QueryByAdGroupId` | `id` | full refresh |
| `keywords` | `Keywords/QueryByAdGroupId` | `id` | full refresh |
| `campaign_performance_daily` | `GenerateReport/Submit` (`CampaignPerformanceReportRequest`, daily) | `campaign_id, date` | `date` |
| `ad_group_performance_daily` | `GenerateReport/Submit` (`AdGroupPerformanceReportRequest`, daily) | `ad_group_id, date` | `date` |
| `ad_performance_daily` | `GenerateReport/Submit` (`AdPerformanceReportRequest`, daily) | `ad_id, date` | `date` |
| `keyword_performance_daily` | `GenerateReport/Submit` (`KeywordPerformanceReportRequest`, daily) | `keyword_id, date` | `date` |

- Accounts are the ones in **Account IDs**, or every account of the customer (`AccountsInfo/Query`); each is read in full with `Account/Query` (currency, time zone, status, payment method type, last change).
- Campaigns, ad groups, ads and keywords are read in full on every sync: Campaign Management has no "changed since" filter. Campaigns are asked for once per campaign type (Search, Shopping, Dynamic Search Ads, Audience, Hotel, Performance Max, App), because the API answers only Search campaigns when no type is given. Ad groups are read per campaign (Performance Max campaigns have asset groups, not ad groups, and are skipped there), ads per ad group (every ad type: text, product, app install, expanded text, dynamic search, responsive and responsive search, hotel; headlines and descriptions are kept as JSON), and keywords per ad group of Search campaigns. That is one call per campaign and two per ad group, so an account with thousands of ad groups takes a while; Microsoft's Bulk service would be the faster way for very large accounts.
- Reports have one row per campaign (or ad group, ad, keyword) and day with data: impressions, clicks, CTR, average CPC and CPM, spend, conversions, conversion rate, cost per conversion, revenue, return on ad spend, all conversions, all revenue and view-through conversions, in the account's currency (`currency_code`), plus names and statuses. Conversions are the `…Qualified` columns, because Microsoft's older `Conversions`, `AllConversions` and `ViewThroughConversions` answer 0 since 2022. CTR, conversion rate and return on ad spend are percentages (`3.99` for 3.99%); a value Microsoft did not compute (`--`) is empty.
- Reports are asked for per account in windows of at most 31 days, from where the read starts up to today (in Pacific time, the Reporting service's default time zone, since a custom range may not end later than that day; today's data is still being counted), as CSV (format version 2.0) in a zip archive. The source submits each report, polls it (2 seconds at first, then up to a minute between polls, about 15 minutes in all), and downloads and unzips the file; a report with no data has no download. Each incremental sync reads **Look back** days again (30 by default) so late conversions are picked up; rows are keyed by ID and day, so a day read again replaces the old one.
- Microsoft's rate limit (error 117, `CallRateExceeded`) and its limit on reports in progress (207, `ConcurrentRequestOverLimit`) come as HTTP 400 and are waited out and retried, as are HTTP 429 and 5xx answers. Microsoft asks for a pause of 60 seconds after a 117; the source retries six times with growing waits (1, 2, 4 … 32 seconds, about a minute in all), so a long run of throttling can still stop a sync.
- Errors come back with Microsoft's message and error code (`Authentication failed… (InvalidCredentials 105)`).
- Left out for now: the Bulk service, asset groups of Performance Max campaigns, ad extensions (assets), audiences, negative keywords, labels, conversion goals, budgets shared between campaigns, and other reports (search query, geographic, age and gender, hourly, impression share and quality score columns).

## Tests

- `npm test`: the config has no problems, row and schema mapping, the report CSV (quoted values, doubled quotes, percentages, `--`, both date formats) read from a zip archive, the report requests sent (type, columns, windows, account scope and header) and polling until done, a failed report reported, Microsoft's faults and rate limits, the sign-in keeping the newest refresh token, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: the Microsoft identity platform's token endpoint, which replaces the refresh token each time; a customer with three accounts (the third not asked for), 15 campaigns of five types, 40 ad groups, 80 ads, 140 keywords, and daily reports of the delivering campaigns, ad groups, ads and keywords, submitted, polled once while pending and downloaded as zipped CSV; a refused developer token, error 105; and one rate-limit answer, error 117) through the Inlet core into a DuckDB warehouse: check, a refused developer token, discover, a first sync of 60 days (10,528 rows over 9 streams), a new campaign with an ad group, two ads and five keywords and late conversions, and an incremental sync (5,587 rows: 31 days of reports again and the new campaign; the entity streams in full) that signs in only with the newest refresh token, because the pasted one has been replaced. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Microsoft's own Bing Ads API v13 reference, in the shape it documents; it was not captured from a real account. Microsoft's REST reference gives each operation's URL and JSON templates but not the HTTP method; the source sends POST, as for every `…/Query` and `GenerateReport` operation, and writes IDs (longs) as text, as those templates show them.
- **Not tested against a real Microsoft Advertising account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
