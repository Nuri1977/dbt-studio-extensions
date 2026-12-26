# Inlet source: Cronitor

Reads the monitors (cron jobs, heartbeats, uptime checks), groups and environments of a [Cronitor](https://cronitor.io) account into a warehouse, through Cronitor's REST API (`https://cronitor.io/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Cronitor's API documentation, in the shape it documents. This source has **not been run against a real Cronitor account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-cronitor-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Cronitor**, and fill in the form.

## Signing in

1. **API key**: in Cronitor, **Settings → API Keys**, a key with monitor read access. It is sent as the user name of HTTP basic auth, with no password.

**Test source** counts your monitors. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Cronitor, Settings → API Keys: a key with monitor read access. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `monitors` | `key` |  | Jobs, heartbeats and checks: schedule, whether passing or paused, tags, environments, assertions and alert lists as JSON |
| `groups` | `key` |  | Groups with their monitor keys as JSON |
| `environments` | `key` |  | Environments and how many monitors are active in each |

The API has no filter for what changed, so every stream is read whole on each sync, 50 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
