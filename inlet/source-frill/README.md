# Inlet source: Frill

Reads the ideas (feature requests), announcements, topics, statuses and followers of a [Frill](https://frill.co) workspace into a warehouse, through Frill's REST API (`https://api.frill.co/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Frill's API documentation, in the shape it documents. This source has **not been run against a real Frill account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-frill-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Frill**, and fill in the form.

## Signing in

1. **API key**: in Frill, **Settings → API**, on plans with API access. It is sent as a bearer token.

**Test source** lists your statuses (`GET /v1/statuses`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Your Frill API key: in Frill, Settings → API (on plans with API access). It is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `ideas` | `idx` |  | Votes, comments and status; topics as JSON |
| `announcements` | `idx` |  | Changelog posts; categories as JSON |
| `topics` | `idx` |  |  |
| `statuses` | `idx` |  |  |
| `followers` | `idx` |  | People who voted, posted or commented |

Frill keys its records by `idx`. The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
