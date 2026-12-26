# Inlet source: FreeAgent

Reads the contacts, invoices, bills, projects and bank accounts of a [FreeAgent](https://www.freeagent.com) company into a warehouse, through FreeAgent's API v2 (`https://api.freeagent.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from FreeAgent's API documentation, in the shape it documents. This source has **not been run against a real FreeAgent account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freeagent-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → FreeAgent**, and fill in the form.

## Signing in

FreeAgent signs in with OAuth 2 only.

1. In the FreeAgent Developer Dashboard (dev.freeagent.com), create an app and copy its **OAuth identifier** and **OAuth secret**.
2. Authorize the app with the company and keep the **refresh token**.
3. Turn on **Sandbox** for a sandbox company.

The source gets a short-lived access token from `/v2/token_endpoint` and renews it when it runs out. **Test source** reads the company (`GET /v2/company`). The secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| OAuth identifier | required | The OAuth identifier of your app from the FreeAgent Developer Dashboard (dev.freeagent.com). |
| OAuth secret | required | Kept in Studio's keystore. The OAuth secret of the same app. |
| Refresh token | required | Kept in Studio's keystore. From authorizing your app with the FreeAgent company (OAuth 2). It reads what that user can see. |
| Sandbox | `false` | On for a FreeAgent sandbox company (api.sandbox.freeagent.com). |
| Start date | none | Read contacts, invoices and bills changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `url` | `updated_at` |  |
| `invoices` | `url` | `updated_at` | Contact and project as their API URLs; amounts in the invoice's currency |
| `bills` | `url` | `updated_at` |  |
| `projects` | `url` |  |  |
| `bank_accounts` | `url` |  | Balances as FreeAgent reports them when read |

FreeAgent's records are keyed by their API URL, so `url` is the key. Contacts, invoices and bills are read from the time of the last sync (`updated_since`), an hour back for safety; projects and bank accounts are read whole on each sync. Pages of 100 follow the `Link` header; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
