# Inlet source: Honeybadger

Reads the projects, faults (grouped errors), deploys, uptime checks and teams of a [Honeybadger](https://www.honeybadger.io) account into a warehouse, through Honeybadger's Data API (`https://app.honeybadger.io/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Honeybadger's API documentation, in the shape it documents. This source has **not been run against a real Honeybadger account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-honeybadger-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Honeybadger**, and fill in the form.

## Signing in

1. **Personal auth token**: in Honeybadger, open your profile → **Authentication → Personal Auth Token**. It reads the projects your user is on.
2. **Region**: `eu` if your account is on `eu-app.honeybadger.io`.

**Test source** lists your projects. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal auth token | required | Kept in Studio's keystore. In Honeybadger, open your profile → Authentication → Personal Auth Token. It reads the projects your user is on. |
| Region | `us` | Where your account is kept: us (app.honeybadger.io) or eu (eu-app.honeybadger.io). |
| Start date | none | Read faults that happened on or after this day (YYYY-MM-DD). Empty for the last 90 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` |  | Projects, with their fault counts and environments as JSON |
| `faults` | `id` | `last_notice_at` | Faults of each project, with their notice count and last time seen |
| `deploys` | `id` |  | Deploys of each project |
| `uptime_sites` | `id` |  | Uptime checks of each project |
| `teams` | `id` |  | Teams |

Faults are read project by project with Honeybadger's `occurred_after` filter, from an hour before the last time a fault was seen, so each sync reads only faults that happened again or are new; the other streams are read whole. Lists follow `links.next`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
