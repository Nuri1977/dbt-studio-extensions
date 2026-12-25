# Inlet source: Productive

Reads the projects, people, companies, deals, tasks and time entries of a [Productive](https://productive.io) agency organization into a warehouse, through Productive's JSON:API (`https://api.productive.io/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Productive's API documentation, in the shape it documents. This source has **not been run against a real Productive account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-productive-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Productive**, and fill in the form.

## Signing in

1. **Organization ID** and **API token**: in Productive, **Settings → API integrations**. Make a token with read access; the organization ID is shown beside it.

**Test source** reads one member. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization ID | required | The number shown with your API tokens: in Productive, Settings → API integrations. |
| API token | required | Kept in Studio's keystore. An API token made on the same page, with read access. It reads what its user can see. |
| Start date | none | Read time entries on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` |  | Projects, with their company and project manager |
| `people` | `id` |  | People in the organization |
| `companies` | `id` |  | Client companies |
| `deals` | `id` |  | Deals and budgets (`budget` says which) |
| `tasks` | `id` |  | Tasks, with their project, assignee and estimate in minutes |
| `time_entries` | `id` |  | Time entries in minutes, on or after the start date |

Every stream is read whole each sync, 200 rows a page. Ids, and the ids of related records (company, project, person and so on), are kept as text, as JSON:API sends them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
