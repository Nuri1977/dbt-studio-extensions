# Inlet source: Flagsmith

Reads the organisations, projects, environments, feature flags and segments of a [Flagsmith](https://www.flagsmith.com) organisation into a warehouse, through Flagsmith's Admin API (`https://api.flagsmith.com/api/v1`, or your own server's).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Flagsmith's API documentation, in the shape it documents. This source has **not been run against a real Flagsmith account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-flagsmith-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Flagsmith**, and fill in the form.

## Signing in

1. **Organisation API key**: in Flagsmith, **Organisation Settings → API Keys → Create API Key**. It is sent as `Authorization: Api-Key <key>`. An environment key (for the SDKs) does not work here.
2. **API address**: only for a self-hosted Flagsmith, such as `https://flagsmith.example.com/api/v1`.

**Test source** counts your projects. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organisation API key | required | Kept in Studio's keystore. In Flagsmith, Organisation Settings → API Keys → Create API Key. It is a key for the Admin API, not an environment key. |
| API address | none | For a self-hosted Flagsmith, the address of its API, such as https://flagsmith.example.com/api/v1. Empty: Flagsmith cloud. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `organisations` | `id` |  |  |
| `projects` | `id` |  |  |
| `environments` | `id` |  | Environments of each project (their SDK keys are left out) |
| `features` | `id` |  | Feature flags of each project: type, default state and value, tags and owners as JSON |
| `segments` | `id` |  | Segments of each project, with their rules as JSON |

The API has no filter for what changed, so every stream is read whole on each sync, following the API's next-page links; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
