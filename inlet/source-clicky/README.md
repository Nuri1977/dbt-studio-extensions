# Inlet source: Clicky

Reads the visitors (sessions), actions and daily visitor and action counts of a [Clicky](https://clicky.com) site into a warehouse, through Clicky's analytics API (`https://api.clicky.com/api/stats/4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Clicky's API documentation, in the shape it documents. This source has **not been run against a real Clicky account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-clicky-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Clicky**, and fill in the form.

## Signing in

1. **Site ID** and **Site key**: in Clicky, open the site, then **Preferences → Info**. Both are sent in the query string, as Clicky asks.

**Test source** reads today's visitor count. The site key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site ID | required | The ID of the site: in Clicky, open the site, then Preferences → Info. |
| Site key | required | Kept in Studio's keystore. The site key shown on the same page. It reads the site's stats. |
| Start date | none | The first day to read (YYYY-MM-DD). Empty for the last 30 days. Clicky keeps visitor and action lists for as long as your plan's history allows. |
| Days to read again | `2` | Each sync reads this many days of daily counts before the last one again, as a day keeps changing until it is over. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `visitors` | `session_id` | `time` | One row a visit (session); custom visitor data as JSON |
| `actions` | `session_id`, `time`, `action_url` | `time` | Page views, clicks, downloads and other actions; keyed by session, time and address |
| `daily_visitors` | `date` | `date` | Visitors a day |
| `daily_actions` | `date` | `date` | Actions a day |

Clicky filters by day, so each sync reads the visitor and action lists from the day of the last one read, and the daily counts from a few days before the last day read. Lists are read 1,000 rows a page. Clicky answers an error inside an HTTP 200 answer, which **Test source** shows.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
