# Inlet source: Paymo

Reads the clients, projects, tasks, time entries and users of a [Paymo](https://www.paymoapp.com) company into a warehouse, through Paymo's REST API (`https://app.paymoapp.com/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Paymo's API documentation, in the shape it documents. This source has **not been run against a real Paymo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paymo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Paymo**, and fill in the form.

## Signing in

1. **API key**: in Paymo, your profile menu → **My Account → API Keys → Generate new API key**. It is sent as the user name of basic sign-in, with `X` as the password, as Paymo asks.

**Test source** reads your user (`GET /api/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An API key: in Paymo, your profile menu → My Account → API Keys → Generate new API key. It is sent as the user name of basic sign-in. |
| Start date | none | Read tasks and time entries changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `clients` | `id` |  |  |
| `projects` | `id` |  | Users and managers as JSON lists of IDs |
| `tasks` | `id` | `updated_on` |  |
| `entries` | `id` | `updated_on` | Time entries; `duration` in seconds |
| `users` | `id` |  |  |

Tasks and time entries are read incrementally with Paymo's `where` filter on `updated_on`, reading an hour again before the last change saved; clients, projects and users are read whole. Paymo answers whole lists without pages.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
