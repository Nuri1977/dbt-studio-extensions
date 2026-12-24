# Inlet source: HiBob

A **HiBob** (Bob) source for [Rosetta Inlet](../core): reads the employees, people fields, time off changes, who's out and tasks of a HiBob company through the **HiBob API v1** (`https://api.hibob.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from HiBob's API documentation, in the shape it documents. This source has **not been run against a real HiBob account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hibob-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → HiBob**, and fill in the form.

## Signing in

1. **Service user**: in Bob, **Settings → Integrations → Automation → Service users → New service user**. Copy its **ID** and **token**, then add it to a permission group that may see the people fields, time off and tasks you want read.
2. They are sent with Basic authentication.

**Test source** reads the list of people fields (`GET /company/people/fields`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Service user ID | required | The ID of an API service user: Settings → Integrations → Automation → Service users. |
| Service user token | required | Kept in Studio's keystore. The token shown with it when the service user is made. |
| Start date | none | Read time off changes made, and who's out, from this day (YYYY-MM-DD). Empty for the last 180 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  | Inactive employees too; the fields named in the request, as readable text |
| `people_fields` | `id` |  |  |
| `time_off_changes` | `request_id`, `change_type` | `synced_at` | Requests made or deleted since the last sync; synced_at is the cursor |
| `whos_out` | `request_id` |  | From the start date to 180 days ahead |
| `tasks` | `id` |  |  |

HiBob's lists are read whole, without paging. Its time off changes carry no time of their own, so each row gets the time of the sync that read it, and the next sync asks for the changes made since a day before that.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
