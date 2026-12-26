# Inlet source: Buttondown

Reads the subscribers, emails and tags of a [Buttondown](https://buttondown.com) newsletter into a warehouse, through Buttondown's REST API (`https://api.buttondown.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Buttondown's API documentation, in the shape it documents. This source has **not been run against a real Buttondown account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-buttondown-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Buttondown**, and fill in the form.

## Signing in

1. **API key**: in Buttondown, **Settings → API**, copy your key. It is sent as `Authorization: Token <key>`.

**Test source** reads one subscriber (`GET /v1/subscribers`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Your Buttondown API key: in Buttondown, Settings → API. It is sent as Authorization: Token <key>. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `subscribers` | `id` |  | The address is the `email` column; tags and metadata as JSON |
| `emails` | `id` |  | Drafts and scheduled emails too, with their status |
| `tags` | `id` |  |  |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
