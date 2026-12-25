# Inlet source: Toast

A **Toast** source for [Rosetta Inlet](../core): reads the orders, employees, jobs, dining options and revenue centers of one Toast restaurant location through the **Toast API** (`ws-api.toasttab.com`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Toast's API documentation, in the shape it documents. This source has **not been run against a real Toast account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-toast-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Toast**, and fill in the form.

## Signing in

1. In Toast Web, **Integrations → Toast API access → Manage credentials**, make a credential with the `orders:read`, `labor:read` and `config:read` scopes, and give it the location.
2. **Client ID** and **Client secret**: from that credential. They are sent to Toast's sign-in (`/authentication/v1/authentication/login`), which gives a token for 24 hours.
3. **Restaurant GUID**: the location to read, sent in the `Toast-Restaurant-External-ID` header.

**Test source** lists the location's jobs (`GET /labor/v1/jobs`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `production` | Production, or the Toast sandbox for test credentials. |
| Client ID | required | The client ID of a Toast API access credential (Toast Web → Integrations → Toast API access → Manage credentials), with the orders:read, labor:read and config:read scopes. |
| Client secret | required | Kept in Studio's keystore. The client secret of that credential. |
| Restaurant GUID | required | The GUID of the restaurant location to read, shown with the credential's locations. |
| Start date | required | Read orders changed on or after this day (YYYY-MM-DD). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `guid` | `modified_at` | Checks, items and payments as JSON; total of the first check |
| `employees` | `guid` |  | Deleted employees too; job GUIDs as a list |
| `jobs` | `guid` |  |  |
| `dining_options` | `guid` |  | Read with the next page token |
| `revenue_centers` | `guid` |  |  |

Orders are asked for by change time (`ordersBulk`), a week at a time from the start date, or from an hour before the newest change already read, to now; each week is saved when it is done, so a long first sync can stop and go on. One source reads one location; add a source per location.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
