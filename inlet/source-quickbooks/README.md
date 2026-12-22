# Inlet source: QuickBooks Online

A **QuickBooks Online** source for [Rosetta Inlet](../core): reads customers, vendors, items, accounts, invoices, payments, bills and purchases of a QuickBooks Online company through Intuit's Accounting API (`https://quickbooks.api.intuit.com/v3/company/<id>`, minor version 75).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-quickbooks-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → QuickBooks Online**, and fill in the form.

## Signing in

OAuth 2.0: the client ID and secret of an app on developer.intuit.com with the `com.intuit.quickbooks.accounting` scope, a refresh token from connecting the app to the company (for example in Intuit's OAuth 2.0 Playground), and the company ID (realm ID). Intuit replaces the refresh token about once a day; the sign-in hook (`hooks.js`) keeps the newest one in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | From your app on developer.intuit.com → Keys and credentials, with the com.intuit.quickbooks.accounting scope. |
| Client secret | required | Kept in Studio's keystore. |
| Refresh token | required | From connecting the app to the company (for example in Intuit's OAuth 2.0 Playground). Intuit replaces it about once a day; Inlet keeps the newest one in Studio's keystore, so this field does not need to change. Kept in Studio's keystore. |
| Company ID | required | The realm ID of the company, shown with the refresh token, or in QuickBooks under Settings → Account and settings → Billing & subscription. |
| Environment | `production` | production for a real company, sandbox for a developer sandbox company. |
| Start date | none | Records changed on or after this day (YYYY-MM-DD). Empty for all of them. |
| Minor version | `75` | Sent as minorversion. Intuit accepts 75 or later. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `customers` | query `Customer` | `id` | `updated_at` |
| `vendors` | query `Vendor` | `id` | `updated_at` |
| `items` | query `Item` | `id` | `updated_at` |
| `accounts` | query `Account` | `id` | `updated_at` |
| `invoices` | query `Invoice` | `id` | `updated_at` |
| `payments` | query `Payment` | `id` | `updated_at` |
| `bills` | query `Bill` | `id` | `updated_at` |
| `purchases` | query `Purchase` | `id` | `updated_at` |

- Each stream is one query: `select * from <Entity> where MetaData.LastUpdatedTime >= '…' order by MetaData.LastUpdatedTime`, 1,000 to a page. Customers, vendors, items and accounts are read with `Active in (true, false)`, so inactive ones come too (QuickBooks hides them otherwise).
- `lines`, `linked_txn`, `custom_fields` and the addresses are JSON. Intuit's times carry the company's offset; they are written in UTC.
- Deleted transactions are not read yet (they need the change data capture endpoint).
- **Environment** sandbox reads a developer sandbox company.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Intuit's token endpoint (which replaces the refresh token on every refresh and refuses the old one) and 220 customers, 40 vendors, 75 items, 60 accounts, 1,100 invoices, 700 payments, 300 bills and 450 purchases, served by the query endpoint with Intuit's query language, and one 429. Between the two syncs the pasted refresh token stops working, so the second sync signs in only with the token the hook kept) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,945 rows over 8 streams), new and changed data, and an incremental sync (22 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from QuickBooks Online's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real QuickBooks Online account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
