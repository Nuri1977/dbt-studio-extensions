# Inlet source: Fathom Analytics

Reads the sites and events of a [Fathom Analytics](https://usefathom.com) account, and each site's daily visits, unique visitors, pageviews, average time and bounce rate (in total, by page and by referrer), into a warehouse, through Fathom's v1 API (`https://api.usefathom.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Fathom's API documentation, in the shape it documents. This source has **not been run against a real Fathom account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-fathom-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Fathom Analytics**, and fill in the form.

## Signing in

1. **API key**: in Fathom, **Settings → API**, create a key that can read the sites you want. It is sent as a bearer token.

**Test source** reads your account (`GET /account`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Fathom API key: in Fathom, Settings → API, create a key with read access to all sites (or to the sites you want). |
| Start date | none | The first day of numbers to read (YYYY-MM-DD). Empty for the last 90 days. |
| Days to read again | `3` | Each sync reads this many days before the last one again, as a day keeps changing until it is over. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `sites` | `id` |  |  |
| `events` | `id` |  | The events set up on each site |
| `daily_pageviews` | `site_id`, `date` | `date` | One row per site and day, in UTC |
| `daily_pages` | `site_id`, `date`, `hostname`, `pathname` | `date` | One row per site, day and page |
| `daily_referrers` | `site_id`, `date`, `referrer_hostname` | `date` | One row per site, day and referring host |

The three daily streams ask the aggregations endpoint for each site, from the start date (or the last day read, less the days to read again) to today, in UTC. Fathom sends the numbers as text; they are written as numbers. Sites and events are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
