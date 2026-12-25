# Inlet source: JazzHR

A **JazzHR** source for [Rosetta Inlet](../core): reads the jobs, applicants, hires, users and activities of a JazzHR account through the **JazzHR API v1** (`https://api.resumatorapi.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from JazzHR's API documentation, in the shape it documents. This source has **not been run against a real JazzHR account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-jazzhr-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → JazzHR**, and fill in the form.

## Signing in

1. **API key**: in JazzHR, **Settings → Integrations → JazzHR API** (a super admin can see it). It is sent as the `apikey` query parameter.

**Test source** reads the users. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In JazzHR, Settings → Integrations → JazzHR API, copy the API key (a super admin can). |
| Start date | none | Read applicants who applied on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `jobs` | `id` |  | Salaries as JazzHR writes them |
| `applicants` | `id` | `apply_date` | Name, apply date and job only |
| `hires` | `applicant_id`, `job_id` |  |  |
| `users` | `id` |  |  |
| `activities` | `id` |  |  |

An incremental sync asks for applicants who applied from a day before the newest apply date it has read; the warehouse keeps one row an applicant. Jobs, hires, users and activities are read whole on each sync. JazzHR answers a page with one record as that record alone; the source reads it the same way.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
