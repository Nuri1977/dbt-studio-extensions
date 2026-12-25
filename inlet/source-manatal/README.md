# Inlet source: Manatal

A **Manatal** source for [Rosetta Inlet](../core): reads the candidates, jobs, matches (a candidate in a job's pipeline), client organizations and contacts of a Manatal account through the **Manatal Open API v3** (`https://api.manatal.com/open/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Manatal's API documentation, in the shape it documents. This source has **not been run against a real Manatal account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-manatal-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Manatal**, and fill in the form.

## Signing in

1. **API key**: in Manatal, **Administration → Features → Open API** (an admin on a plan with the Open API can see it). It is sent as `Authorization: Token <key>`.

**Test source** reads the first job. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Manatal, Administration → Features → Open API, copy the API key (an admin on a plan with the Open API can). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `candidates` | `id` |  | Tags as JSON |
| `jobs` | `id` |  |  |
| `matches` | `id` |  | A candidate in a job's pipeline, with the stage |
| `organizations` | `id` |  | Your clients |
| `contacts` | `id` |  | People at your clients |

Every stream is read whole on each sync, 100 records a page, so a match's new stage shows on the next sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
