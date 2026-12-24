# Inlet source: Culture Amp

A **Culture Amp** source for [Rosetta Inlet](../core): reads the employees, employee demographics, performance cycles and performance evaluations of a Culture Amp account through the **Culture Amp Public API v1** (`https://api.cultureamp.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Culture Amp's API documentation, in the shape it documents. This source has **not been run against a real Culture Amp account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-culture-amp-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Culture Amp**, and fill in the form.

## Signing in

1. **API credentials**: a Culture Amp account admin makes them in **Settings → Integrations → Public API**, with read access to employees, employee demographics and performance evaluations. Copy the **Account ID**, **Client ID** and **Client secret**.
2. The source trades them for an access token at `POST /v1/oauth2/token` (scoped to that account) and renews it when it runs out.

**Test source** reads the first employee (`GET /v1/employees`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your Culture Amp account ID, shown with the API credentials: Settings → Integrations → Public API. |
| Client ID | required | The Client ID of the API credentials. |
| Client secret | required | Kept in Studio's keystore. The Client secret shown with it when the credentials are made. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` | `updated_at` |  |
| `employee_demographics` | `employee_id`, `name` |  | One row for each employee and demographic |
| `performance_cycles` | `id` |  |  |
| `performance_evaluations` | `id` |  | Read for each performance cycle |

Lists are read 100 to a page, following each answer's next path. The employee list has no change-time filter, so each incremental sync reads it again and keeps the employees changed since a day before the newest change already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
