# Inlet source: Umami

Reads the websites of an [Umami Cloud](https://umami.is) account and, for each website, its daily pageviews and visits, its sessions and its events, into a warehouse, through the Umami Cloud API (`https://api.umami.is/v1`). A self-hosted Umami signs in with a user name and password instead of an API key, which this source does not do yet.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Umami's API documentation, in the shape it documents. This source has **not been run against a real Umami account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-umami-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Umami**, and fill in the form.

## Signing in

1. **API key**: in Umami Cloud, **Settings → API keys**, create a key. It is sent in the `x-umami-api-key` header.

**Test source** counts your websites (`GET /websites`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An Umami Cloud API key: in Umami Cloud, Settings → API keys, create a key. It is sent in the x-umami-api-key header. |
| Start date | none | The first day to read (YYYY-MM-DD). Empty for the last 30 days. |
| Days to read again | `2` | Each sync reads this many days of daily numbers before the last one again, as a day keeps changing until it is over. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `websites` | `id` |  |  |
| `daily_pageviews` | `website_id`, `date` | `date` | One row per website and day, in UTC |
| `daily_sessions` | `website_id`, `date` | `date` | Visits per website and day, in UTC |
| `sessions` | `id` | `created_at` | One row per visitor session, with browser, device and place |
| `events` | `id` | `created_at` | Pageviews (event type 1) and custom events (type 2) |

Every stream but websites asks each website for the time from the start date (or the last read, less the days to read again for daily numbers and an hour for sessions and events) to now.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
