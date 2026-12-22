# Inlet source: Google Search Console

A **Google Search Console** source for [Rosetta Inlet](../core): reads your Search Console properties, their sitemaps and daily search performance (clicks, impressions, CTR and average position) by date, query, page, page and query, country and device, through the Search Console API (`https://www.googleapis.com/webmasters/v3`: `sites.list`, `sitemaps.list` and `searchAnalytics.query`).

> **Tested on sample data only.** This source has been tested against a local emulator that answers with sample data in the shape Google's Search Console API reference documents. It has **not been run against a real Search Console property yet**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with read hooks in [hooks.js](hooks.js) for the search analytics reports (a POST per property, search type and day, paged with `startRow`). It talks to the API with Node's own `fetch`, so it bundles no Google client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-google-search-console-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Google Search Console**, and fill in the form.

## Signing in

Turn on the **Google Search Console API** in a Google Cloud project (APIs & Services → Library). Then one of two ways, picked with **Sign in with**:

- `service_account`: make a service account in the project, add a JSON key, and paste the whole key file. In Search Console, add the service account's email (`…@….iam.gserviceaccount.com`) as a user of each property (Settings → **Users and permissions** → Add user; **Restricted** is enough). The source signs a token request with the key and asks only for the scope `https://www.googleapis.com/auth/webmasters.readonly`.
- `oauth`: an OAuth client of the project (client ID and secret) and a refresh token from a user with access to the properties authorizing the client with the scope `https://www.googleapis.com/auth/webmasters.readonly`. Google's refresh tokens stay the same when used; the source asks `https://oauth2.googleapis.com/token` for a new access token each sync.

The key, client secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | required | `service_account` (the JSON key) or `oauth` (client ID, client secret and refresh token); see above. |
| Properties | none | Only these properties, written as Search Console lists them (`https://www.example.com/` for a URL-prefix property, `sc-domain:example.com` for a domain property), separated by commas. Empty for every verified property the account can see. |
| Start date | 16 months ago | Search performance from this day (YYYY-MM-DD, Pacific time, as Search Console counts days). Search Console keeps 16 months, so an earlier day (or an empty field) starts 16 months ago. |
| Look back (days) | `3` | On an incremental sync, read this many days again before the last day read, because the last days keep changing until they are final. |
| Search types | `web` | Any of `web`, `image`, `video`, `news`, `discover`, `googleNews`; each is a value of the `search_type` column. |
| Data | `final` | `final` reads finished days only (two to three days behind); `all` also reads the fresh days, like the Search Console screen (set **Look back** to at least 3 then, so the fresh days are read again once final). |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `sites` | `GET /sites` | `site_url` | full refresh |
| `sitemaps` | `GET /sites/{site}/sitemaps` | `site_url, path` | full refresh |
| `search_analytics_by_date` | `POST /sites/{site}/searchAnalytics/query`, dimensions `date` | `site_url, search_type, date` | `date` |
| `search_analytics_by_query` | same, `date, query` | `site_url, search_type, date, query` | `date` |
| `search_analytics_by_page` | same, `date, page` | `site_url, search_type, date, page` | `date` |
| `search_analytics_by_page_query` | same, `date, page, query` | `site_url, search_type, date, page, query` | `date` |
| `search_analytics_by_country` | same, `date, country` | `site_url, search_type, date, country` | `date` |
| `search_analytics_by_device` | same, `date, device` | `site_url, search_type, date, device` | `date` |

- `sites` lists the properties the account can read (unverified ones are left out, they cannot be queried) with the permission level; `sitemaps` the sitemaps submitted for each, with their warnings, errors and submitted URLs by type (`contents`). Both are read in full every sync.
- The reports have one row per property, search type, day and dimension value: clicks, impressions, CTR (0 to 1) and average position (empty for Discover and Google News, which have none). Countries are ISO 3166-1 alpha-3 codes in lower case (`usa`, `mkd`); devices `DESKTOP`, `MOBILE` or `TABLET`. Pages are full URLs.
- Reports with a query or page dimension are asked for **one day at a time**, as Google recommends, since Search Console caps the rows it gives for each day; the date, country and device reports for the whole range at once. Each request asks for up to 25,000 rows and goes on with `startRow` until a page comes back short. Queries Search Console keeps private (anonymized) are not in the query reports, so their clicks add up to less than the date report.
- Each incremental sync starts **Look back** days (3 by default) before the last day read, because recent days keep changing; rows are keyed, so a day read again replaces the old one. With **Data** `final`, days that are not final yet are not read, and they come in on a later sync.
- Rate limits (HTTP 429, and 403 with `rateLimitExceeded`) are waited out and retried. A first sync of 16 months asks for about 490 days per property, search type and query or page report; Search Console allows 1,200 requests a minute per property.
- Left out for now: the `hour` dimension (`hourly_all`), `searchAppearance`, the AI scope (`scope: generativeAi`), filters, URL inspection, and adding or removing properties and sitemaps (this source only reads).

## Tests

- `npm test`: the config has no problems, the property hooks, row mapping, the sign-in config, a check with an OAuth refresh token (and a refused one, and a property the account cannot read), the exact requests sent (one day at a time per search type, the property encoded in the address, `startRow` paging at 25,000), the 16-month floor and lookback, registration, and `tests/recorded.test.js`: a full run against a local emulator with **sample data** (`tests/recorded/`: Google's token endpoint checking a signed JWT of a key pair made for the test run, three properties (one unverified and left out), their sitemaps, and search performance for web and image search, pages of 100 rows in the test, one 429) through the Inlet core into a DuckDB warehouse: check with a service account key, a key Google refuses, discover, a first sync of 27 final days (11,939 rows over 8 streams), one more final day, changed clicks on an earlier day and a new sitemap, and an incremental sync (2,216 rows: 5 days again; sites and sitemaps in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The sample data was written from Google's own Search Console API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Search Console property yet**, and not yet run in the desktop app. A run with a real property may show fields or behaviour the sample data does not. See [TESTING.md](../../TESTING.md) to test it.
