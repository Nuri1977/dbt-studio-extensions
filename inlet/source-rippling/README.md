# Inlet source: Rippling

A **Rippling** source for [Rosetta Inlet](../core): reads the employees, departments, teams, levels, work locations and leave requests of a Rippling company through the **Rippling Platform API** (`https://api.rippling.com/platform/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Rippling's API documentation, in the shape it documents. This source has **not been run against a real Rippling account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-rippling-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Rippling**, and fill in the form.

## Signing in

1. **API token**: a Rippling admin makes one in **Settings → Company settings → API tokens**, with read access to employees, company data and leave requests. It is sent as a Bearer token.

**Test source** reads the company (`GET /companies/current`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Rippling API token: Settings → Company settings → API tokens (an admin makes it, with read scopes for employees, company and leave). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  | Terminated employees too |
| `departments` | `id` |  |  |
| `teams` | `id` |  |  |
| `levels` | `id` |  |  |
| `work_locations` | `id` |  |  |
| `leave_requests` | `id` | `updated_at` | Kept when changed since a day before the newest change already read |

Employees, departments and teams are read 100 to a page. Rippling's leave request list has no change-time filter, so each incremental sync reads it again and keeps the requests changed since a day before the newest change already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
