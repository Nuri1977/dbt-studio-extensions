# Inlet source: Airbrake

Reads the projects, error groups, the newest notices of each group, and the deploys of an [Airbrake](https://www.airbrake.io) account into a warehouse, through Airbrake's REST API (`https://api.airbrake.io/api/v4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Airbrake's API documentation, in the shape it documents. This source has **not been run against a real Airbrake account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-airbrake-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Airbrake**, and fill in the form.

## Signing in

1. **User API key**: in Airbrake, your avatar → **Profile → API keys**: the user key. It reads the projects you can see.

**Test source** counts your projects. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| User API key | required | Kept in Studio's keystore. In Airbrake, your avatar → Profile → API keys: your user key. It reads the projects you can see. |
| Notices per group | `100` | How many of the newest notices to read for each error group (100 a page). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` |  | Projects, with their deploy, error and notice counts |
| `groups` | `id` |  | Error groups of each project: resolved, muted, the error and its context as JSON |
| `notices` | `id` |  | The newest notices of each error group (Notices per group), with errors, context, environment, session and params as JSON |
| `deploys` | `id` |  | Deploys of each project |

Every stream is read whole on each sync, 100 rows a page; notices stop after the number set in **Notices per group**. The key is sent as Airbrake's `key` query parameter.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
