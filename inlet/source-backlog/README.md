# Inlet source: Backlog

Reads the issues, projects and users of a [Backlog](https://backlog.com) space (Nulab's project tracker) into a warehouse, through Backlog's API v2 (`https://<space>.backlog.com/api/v2`, or `.backlog.jp`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Backlog's API documentation, in the shape it documents. This source has **not been run against a real Backlog account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-backlog-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Backlog**, and fill in the form.

## Signing in

1. **Space address**: as in `acme.backlog.com`.
2. **API key**: in Backlog, **Personal settings → API**, register a key. It is sent as the `apiKey` query parameter, as Backlog asks.

**Test source** reads the space (`GET /api/v2/space`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Space address | required | Your Backlog space address, as in acme.backlog.com or acme.backlog.jp. |
| API key | required | Kept in Studio's keystore. In Backlog, your avatar → Personal settings → API, register a key. It reads what your user can see. |
| Start date | none | Read issues changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `issues` | `id` | `updated` | Every project your user can see; type, status, priority and people as names; category, versions and milestone as JSON |
| `projects` | `id` |  | Archived projects too |
| `users` | `id` |  | The space's users; reading them needs a user that can see the member list |

Issues are read in order of change from the day of the last sync (`updatedSince` takes a day, so rows from before the saved time are dropped), 100 a page. Projects and users come in one answer and are read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
