# Inlet source: Tally

A **Tally** source for [Rosetta Inlet](../core): reads the forms, form submissions and workspaces of a Tally account through the **Tally API** (`api.tally.so`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Tally's API documentation, in the shape it documents. This source has **not been run against a real Tally account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-tally-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Tally**, and fill in the form.

## Signing in

**API key** (`tly-…`): in Tally, **Settings → API keys → Create API key**. It is sent as a Bearer token.

**Test source** reads your own user (`GET /users/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Tally API key (tly-…): Settings → API keys → Create API key. |
| Start date | none | Read submissions made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `forms` | `id` |  | With their submission counts |
| `submissions` | `id` | `submitted_at` | One form at a time; the answers as JSON |
| `workspaces` | `id` |  |  |

Lists are read 100 to a page. Submissions are asked for from the start date, or from an hour before the newest one already read, for each form.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
