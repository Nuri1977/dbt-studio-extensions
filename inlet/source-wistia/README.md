# Inlet source: Wistia

A **Wistia** source for [Rosetta Inlet](../core): reads the medias (videos and other files), projects and viewing events of a Wistia account through the **Wistia Data API** (`https://api.wistia.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Wistia's API documentation, in the shape it documents. This source has **not been run against a real Wistia account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-wistia-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Wistia**, and fill in the form.

## Signing in

In Wistia, open **Account → Settings → API Access**, make a token with read access, and copy it. It is sent as a Bearer token. **Test source** reads the account (`GET /account.json`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Wistia API token with read access: Account → Settings → API Access. Sent as a Bearer token. |
| Start date | none | Read viewing events from this day (YYYY-MM-DD) on the first sync. Empty for every event Wistia still keeps. Medias and projects are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `medias` | `id` |  | Videos, audio, images and documents |
| `projects` | `id` |  |  |
| `events` | `event_key` | `received_at` | One row per viewing session, from `start_date` |

Lists are read 100 to a page. Events are asked for from the day of the start date, or of the newest `received_at` already read, and the ones older than that time are dropped. Left out for now: per-media stats, captions, customizations and visitors.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
