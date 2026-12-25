# Inlet source: beehiiv

A **beehiiv** source for [Rosetta Inlet](../core): reads the subscriptions, posts, segments and custom fields of one beehiiv publication through the **beehiiv API v2** (`https://api.beehiiv.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from beehiiv's API documentation, in the shape it documents. This source has **not been run against a real beehiiv account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-beehiiv-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → beehiiv**, and fill in the form.

## Signing in

1. **API key**: in beehiiv, **Settings → Workspace settings → API**, then **Create new API key**. It is sent as a bearer token.
2. **Publication ID**: the `pub_…` ID shown beside the API keys.

**Test source** reads the publication (`GET /publications/{id}`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In beehiiv, Settings → Workspace settings → API, then Create new API key. |
| Publication ID | required | The publication to read, starting with pub_ (shown beside the API keys). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `subscriptions` | `id` |  | Paged by cursor; custom fields as JSON |
| `posts` | `id` |  | Numbers (stats) as JSON |
| `segments` | `id` |  |  |
| `custom_fields` | `id` |  |  |

beehiiv gives times as seconds since 1970; they are read as timestamps. The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
