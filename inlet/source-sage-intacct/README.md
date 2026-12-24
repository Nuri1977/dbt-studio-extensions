# Inlet source: Sage Intacct

A **Sage Intacct** source for [Rosetta Inlet](../core): reads the customers, vendors, general ledger accounts, AR invoices, AP bills and journal entries of a Sage Intacct company through the **Sage Intacct REST API** (`https://api.intacct.com/ia/api/v1`) and its query service.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Sage's API documentation, in the shape it documents. This source has **not been run against a real Sage account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sage-intacct-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Sage Intacct**, and fill in the form.

## Signing in

Sage Intacct signs in with OAuth 2.0 client credentials, as a Web Services user:

1. In the [Sage Developer Portal](https://developer.sage.com/intacct/), create an app for the REST API and copy its **client ID** and **client secret**.
2. In Sage Intacct, **Company → Setup → Company → Security**, add the app's client ID under **Authorized client applications**, and link it to a **Web Services user** whose role may read the objects above.
3. Fill in that user's **user ID**, the **company ID**, and, for one entity of a multi-entity company, the **entity ID**.

The token request carries the user as `user@company|entity`. **Test source** queries one general ledger account. The client secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The client ID of your app in the Sage Developer Portal (Apps → your app). |
| Client secret | required | Kept in Studio's keystore. The app's client secret. |
| Web Services user | required | The user ID of a Web Services user of the company that the app runs as; it reads what that user's role allows. |
| Company ID | required | The company ID you sign in to Sage Intacct with. |
| Entity ID | none | An entity of a multi-entity company to read; empty for the top level. |
| Start date | none | Read records changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `key` |  |  |
| `vendors` | `key` |  |  |
| `gl_accounts` | `key` |  |  |
| `ar_invoices` | `key` |  | Header totals, without lines |
| `ap_bills` | `key` |  | Header totals, without lines |
| `journal_entries` | `key` |  | Headers, without lines |

Every object is read with the query service, 1,000 records to a page, oldest change first; each incremental sync asks for records changed after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
