# Inlet source: Circle

A **Circle** source for [Rosetta Inlet](../core): reads the members, spaces, posts, comments and events of a Circle community through the **Circle Admin API v2** (`https://app.circle.so/api/admin/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Circle's API documentation, in the shape it documents. This source has **not been run against a real Circle account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-circle-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Circle**, and fill in the form.

## Signing in

1. **Admin API token**: in your community, **Settings → Developers → Tokens**, create a token of the **Admin V2** type. Only community admins can make one. It is sent as a bearer token.

**Test source** reads your community (`GET /community`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Admin API token | required | Kept in Studio's keystore. A token for the Admin API v2: in your community, Settings → Developers → Tokens, create a token of the Admin V2 type. Only community admins can make one. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `community_members` | `id` |  | Member tags as JSON |
| `spaces` | `id` |  |  |
| `posts` | `id` |  |  |
| `comments` | `id` |  | The post, space and author as columns; the body as HTML |
| `events` | `id` |  | Start time, length and RSVP count from the event settings |

The Admin API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
