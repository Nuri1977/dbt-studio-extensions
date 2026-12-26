# Inlet source: GitBook

Reads the organizations, spaces, collections, members and change requests that a [GitBook](https://www.gitbook.com) user can see into a warehouse, through GitBook's REST API (`https://api.gitbook.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from GitBook's API documentation, in the shape it documents. This source has **not been run against a real GitBook account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gitbook-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → GitBook**, and fill in the form.

## Signing in

1. **Personal access token**: in GitBook, **Settings → Developer settings → Personal access tokens**. It reads what your user can see, and is sent as a bearer token.

**Test source** reads your user (`GET /v1/user`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A personal access token: in GitBook, Settings → Developer settings → Personal access tokens. It reads what your user can see, and is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `organizations` | `id` |  |  |
| `spaces` | `id` |  | Read organization by organization |
| `collections` | `id` |  | Read organization by organization |
| `members` | `organization_id`, `id` |  | Keyed by organization and user |
| `change_requests` | `id` |  | Read space by space |

Page contents are not read. Every stream is read whole on each sync, 100 records a page, following GitBook's next page token; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
