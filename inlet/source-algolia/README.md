# Inlet source: Algolia

An **Algolia** source for [Rosetta Inlet](../core): reads the indices, daily search counts, top searches and API logs of an Algolia application, and the records of one index you choose, through the **Algolia Search API v1** (`https://<APP>.algolia.net/1`) and **Analytics API v2** (`https://analytics.us.algolia.com/2` or `analytics.de`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Algolia's API documentation, in the shape it documents. This source has **not been run against a real Algolia account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-algolia-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Algolia**, and fill in the form.

## Signing in

1. **Application ID** and **API key**: both in **Settings → API Keys**. The key needs the `listIndexes`, `logs`, `analytics` and (for the records stream) `browse` rights; the Admin API key has them all, or make a key with just these. They are sent in the `X-Algolia-Application-Id` and `X-Algolia-API-Key` headers.
2. **Analytics region**: `us` or `de`, as shown in **Settings → Team and Access → Infrastructure**.

**Test source** lists the indices (`GET /1/indexes`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Application ID | required | Settings → API Keys in the Algolia dashboard. |
| API key | required | Kept in Studio's keystore. An API key with the listIndexes, logs, analytics and browse rights (the Admin API key has all of them): Settings → API Keys. |
| Analytics region | `us` | Where the application's analytics are kept: Settings → Team and Access → Infrastructure → Analytics region. |
| Index to read records from | none | Leave empty to skip the records stream; the key needs the browse right on this index. |
| Search counts from | `2026-01-01` | The first sync reads daily search counts from this day (Algolia keeps 90 days on most plans). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `indices` | `name` |  |  |
| `search_counts` | `index`, `date` | `date` | Per primary index and day (replicas share their primary's analytics) |
| `top_searches` | `index`, `search` |  | Per primary index, over the last 30 days |
| `logs` | `sha1` | `timestamp` | The last API calls Algolia keeps (headers and bodies are left out) |
| `records` | `object_id` |  | Only when an index is chosen; each record whole as JSON |

Logs are read 1,000 to a page and records with Algolia's browse cursor. Each incremental sync reads the last two days of search counts again (today's count is still growing), and reads the logs again, keeping those from an hour before the newest one already read; Algolia keeps only recent logs, so older ones are not there to read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
