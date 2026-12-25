# Inlet source: Simple Analytics

Reads the daily pageviews and visitors of a [Simple Analytics](https://simpleanalytics.com) website, and its pages, referrers and countries for each day, into a warehouse, through the Stats API (`https://simpleanalytics.com/<website>.json`, version 6). One connection reads one website.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Simple Analytics's API documentation, in the shape it documents. This source has **not been run against a real Simple Analytics account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-simple-analytics-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Simple Analytics**, and fill in the form.

## Signing in

1. **API key** and **User ID**: in Simple Analytics, **Account settings → API keys**, create a key; your user ID is shown beside it. They are sent in the `Api-Key` and `User-Id` headers, which a private website needs.
2. **Website**: the website as it is added in Simple Analytics, such as `example.com`.

**Test source** asks for the last 30 days of pageviews. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An API key: in Simple Analytics, Account settings → API keys, create a key (it starts with sa_api_key_). |
| User ID | required | Your user ID, shown next to the API keys (it starts with sa_user_id_). |
| Website | required | The website as it is added in Simple Analytics, such as example.com. |
| Start date | none | The first day to read (YYYY-MM-DD). Empty for the last 30 days. |
| Days to read again | `2` | Each sync reads this many days before the last one again, as a day keeps changing until it is over. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `daily_stats` | `hostname`, `date` | `date` | One row per day, in UTC |
| `daily_pages` | `hostname`, `date`, `value` | `date` | One row per day and page path |
| `daily_referrers` | `hostname`, `date`, `value` | `date` | One row per day and referrer |
| `daily_countries` | `hostname`, `date`, `value` | `date` | One row per day and country code |

`daily_stats` asks for the whole range at once; the three other streams ask one day at a time, so each row belongs to one day. Every stream starts from the start date (or the last day read, less the days to read again) and runs to today, in UTC.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
