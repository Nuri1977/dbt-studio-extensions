# Inlet source: OpenProject

Reads the work packages, projects, versions, time entries and statuses of an [OpenProject](https://www.openproject.org) instance, cloud or your own server, into a warehouse, through OpenProject's API v3 (`<address>/api/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from OpenProject's API documentation, in the shape it documents. This source has **not been run against a real OpenProject account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-openproject-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → OpenProject**, and fill in the form.

## Signing in

1. **OpenProject address**: the address you open OpenProject at.
2. **API key**: in OpenProject, **My account → Access tokens**, create an API token. It is sent as Basic auth with the user name `apikey`.

**Test source** reads your own user (`GET /api/v3/users/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| OpenProject address | required | The address you open OpenProject at, as in https://acme.openproject.com or your own server. |
| API key | required | Kept in Studio's keystore. In OpenProject, your avatar → My account → Access tokens, create an API token. It reads what your user can see. |
| Start date | none | Read work packages and time entries changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `work_packages` | `id` | `updated_at` | Type, status, priority, project and people as their titles; estimated time as ISO 8601 text, as in PT2H |
| `projects` | `id` |  |  |
| `versions` | `id` |  |  |
| `time_entries` | `id` | `updated_at` | Hours as ISO 8601 text, as in PT1H30M |
| `statuses` | `id` |  |  |

Work packages and time entries are read in order of change, filtered on `updatedAt` from the last sync, an hour back for safety. Projects, versions and statuses are read whole on each sync. Lists come 100 a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
