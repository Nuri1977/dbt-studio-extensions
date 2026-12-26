# Inlet source: Freshteam

Reads the employees, departments, branches, teams, job postings and time off of a [Freshteam](https://www.freshworks.com/hrms/) account into a warehouse, through Freshteam's REST API (`https://{domain}.freshteam.com/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Freshteam's API documentation, in the shape it documents. This source has **not been run against a real Freshteam account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshteam-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Freshteam**, and fill in the form.

## Signing in

1. **Domain**: the first part of your Freshteam address, `acme` for `acme.freshteam.com`.
2. **API key**: in Freshteam, your profile picture → **API Settings**. It is sent as a bearer token.

**Test source** lists your departments (`GET /api/departments`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Domain | required | The first part of your Freshteam address: acme for acme.freshteam.com. |
| API key | required | Kept in Studio's keystore. Your API key: in Freshteam, your profile picture → API Settings. It is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  | Team IDs as JSON |
| `departments` | `id` |  |  |
| `branches` | `id` |  |  |
| `teams` | `id` |  |  |
| `job_postings` | `id` |  |  |
| `time_offs` | `id` |  | Leave requests and their status |

Every stream is read whole on each sync, following the `Link` header from page to page; the warehouse keeps one row a record. Applicants and salary details are not read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
