# Inlet source: Businessmap

Reads the cards, boards, workspaces and users of a [Businessmap](https://businessmap.io) account (formerly Kanbanize) into a warehouse, through Businessmap's API v2 (`https://<subdomain>.kanbanize.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Businessmap's API documentation, in the shape it documents. This source has **not been run against a real Businessmap account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-businessmap-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Businessmap**, and fill in the form.

## Signing in

1. **Account subdomain**: the first part of your Businessmap address.
2. **API key**: in Businessmap, **your avatar → API**, copy the key. It is sent as the `apikey` header.

**Test source** reads your own user (`GET /api/v2/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account subdomain | required | The first part of your Businessmap address, as in <subdomain>.kanbanize.com or <subdomain>.businessmap.io. |
| API key | required | Kept in Studio's keystore. In Businessmap, your avatar → API, copy the API key. It reads what your user can see. |
| Start date | none | Read cards changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `cards` | `card_id` | `last_modified` | Every board your user can see; board, column, lane, owner and type as IDs |
| `boards` | `board_id` |  |  |
| `workspaces` | `workspace_id` |  |  |
| `users` | `user_id` |  | Reading users needs a user that can see the account's members |

Cards are read from the time of the last sync (`last_modified_from`), an hour back for safety, 200 a page. Boards, workspaces and users come in one answer and are read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
