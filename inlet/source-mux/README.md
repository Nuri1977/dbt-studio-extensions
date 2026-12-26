# Inlet source: Mux

Reads the video assets, live streams and direct uploads of a [Mux](https://www.mux.com) environment into a warehouse, through the Mux Video API (`https://api.mux.com/video/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Mux's API documentation, in the shape it documents. This source has **not been run against a real Mux account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mux-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mux**, and fill in the form.

## Signing in

1. **Access token ID** and **Secret key**: in the Mux dashboard, **Settings → Access Tokens**, create a token for one environment with Mux Video read access. They are sent with basic auth.

**Test source** reads one asset (`GET /video/v1/assets`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token ID | required | In the Mux dashboard, Settings → Access Tokens, create a token for one environment with Mux Video read access, and copy its ID. |
| Secret key | required | Kept in Studio's keystore. The secret key shown with the token, once. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `assets` | `id` |  | Playback IDs and tracks as JSON |
| `live_streams` | `id` |  | With the IDs of their recent recordings as JSON |
| `uploads` | `id` |  | Direct uploads and the asset each one made |

A token reads one environment. The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
