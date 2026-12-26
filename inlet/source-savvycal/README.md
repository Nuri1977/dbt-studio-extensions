# Inlet source: SavvyCal

Reads the scheduled events and scheduling links of a [SavvyCal](https://savvycal.com) account into a warehouse, through SavvyCal's REST API (`https://api.savvycal.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from SavvyCal's API documentation, in the shape it documents. This source has **not been run against a real SavvyCal account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-savvycal-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SavvyCal**, and fill in the form.

## Signing in

1. **Personal access token**: in SavvyCal, **Settings → Developers**, create a token. It is sent as a bearer token.

**Test source** reads your user (`GET /v1/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A SavvyCal personal access token: in SavvyCal, Settings → Developers, create a token (it starts with pt_secret_). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `events` | `id` |  | Past and upcoming, cancelled ones too; attendees as JSON |
| `links` | `id` |  | Your scheduling links, with their durations as JSON |

The API has no filter for what changed, so both streams are read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
