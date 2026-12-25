# Inlet source: Healthchecks.io

Reads the checks, the up and down flips of each check, and the notification channels of a [Healthchecks.io](https://healthchecks.io) project into a warehouse, through its management API (`/api/v3`). It works with healthchecks.io and with a self-hosted Healthchecks server.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Healthchecks.io's API documentation, in the shape it documents. This source has **not been run against a real Healthchecks.io account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-healthchecks-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Healthchecks.io**, and fill in the form.

## Signing in

1. **API key**: open the project in Healthchecks.io → **Settings → API Access**. A read-only key is enough. It is sent in the `X-Api-Key` header.
2. **Server address**: leave it for healthchecks.io, or put your own server's address.

**Test source** lists your checks (`GET /api/v3/checks/`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A project API key: in Healthchecks.io, open the project → Settings → API Access. A read-only key is enough. It is sent in the X-Api-Key header. |
| Server address | `https://healthchecks.io` | Leave as it is for healthchecks.io, or put the address of your own Healthchecks server. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `checks` | `id` |  | Keyed by `uuid`, or by `unique_key` with a read-only key |
| `flips` | `check_id`, `timestamp` |  | Read check by check; `up` is true or false |
| `channels` | `id` |  |  |

A key is one project; use one connection a project. The API has no paging or filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record. Pings are not read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
