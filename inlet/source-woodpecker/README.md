# Inlet source: Woodpecker

Reads the campaigns and prospects of a [Woodpecker](https://woodpecker.co) account, and the prospects in each campaign, into a warehouse, through Woodpecker's v1 REST API (`https://api.woodpecker.co/rest/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Woodpecker's API documentation, in the shape it documents. This source has **not been run against a real Woodpecker account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-woodpecker-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Woodpecker**, and fill in the form.

## Signing in

1. **API key**: in Woodpecker, **Marketplace → Integrations → API keys**, create a key. It is sent in the `x-api-key` header.

**Test source** lists your campaigns (`GET /campaign_list`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Woodpecker API key: in Woodpecker, Marketplace → Integrations → API keys, create a key. It is sent in the x-api-key header. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `campaigns` | `id` |  |  |
| `prospects` | `id` |  | Tags as comma separated text, as the API gives them |
| `campaign_prospects` | `campaign_id`, `id` |  | One row per campaign and prospect; the campaign details as JSON |

Prospects are read 500 a page, oldest id first. The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
