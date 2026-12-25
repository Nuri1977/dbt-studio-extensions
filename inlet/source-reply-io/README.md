# Inlet source: Reply.io

Reads the sequences (called campaigns in the API), people, email accounts and templates of a [Reply.io](https://reply.io) account into a warehouse, through Reply's v1 REST API (`https://api.reply.io/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Reply.io's API documentation, in the shape it documents. This source has **not been run against a real Reply.io account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-reply-io-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Reply.io**, and fill in the form.

## Signing in

1. **API key**: in Reply, **Settings → API key**. It is sent in the `x-api-key` header.

**Test source** lists your email accounts (`GET /emailAccounts`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Your Reply.io API key: in Reply, Settings → API key (or Profile → API key). It is sent in the x-api-key header. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `campaigns` | `id` |  | Reply calls these sequences; counts of deliveries, opens and replies |
| `people` | `id` |  | Custom fields as JSON |
| `email_accounts` | `id` |  |  |
| `templates` | `id` |  | The body as HTML |

The v1 API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record. Reply limits API calls (one call to the same endpoint every 10 seconds on some plans); answers 429 are waited out and retried.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
