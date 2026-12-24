# Inlet source: Zenefits

A **Zenefits** (TriNet Zenefits) source for [Rosetta Inlet](../core): reads the people, employments, departments, locations, vacation types and vacation requests of a Zenefits company through the **Zenefits REST API** (`https://api.zenefits.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zenefits's API documentation, in the shape it documents. This source has **not been run against a real Zenefits account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zenefits-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zenefits**, and fill in the form.

## Signing in

1. **API token**: a Zenefits admin makes one for a custom integration (**App Directory → Custom integrations → REST API**), with read access to people, employments and time off. It is sent as a Bearer token.

**Test source** reads the company (`GET /core/companies`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Zenefits REST API token: an admin makes it in the App Directory → Custom integrations → REST API. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `people` | `id` |  | Terminated people too; department, location and manager as ids |
| `employments` | `id` |  | Pay as text amounts turned into numbers |
| `departments` | `id` |  |  |
| `locations` | `id` |  |  |
| `vacation_types` | `id` |  |  |
| `vacation_requests` | `id` | `created_date` | Kept when made from a week before the newest one already read |

Lists are read 100 to a page, following each answer's next link. The vacation request list has no date filter, so each incremental sync reads it again and keeps the requests made from a week before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
