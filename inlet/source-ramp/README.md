# Inlet source: Ramp

A **Ramp** source for [Rosetta Inlet](../core): reads the business, users, departments, locations, cards, spend limits (funds), spend programs, transactions, reimbursements, bills, vendors, receipts, statements and transfers of a Ramp account through the **Ramp Developer API** (`https://api.ramp.com/developer/v1`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Ramp's API reference, in the shape it documents. This source has **not been run against a real Ramp account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-ramp-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Ramp**, and fill in the form.

## Signing in

Ramp signs apps in with OAuth 2.0 **client credentials**.

1. In Ramp's developer settings, an admin creates an app that uses the **client credentials** grant.
2. Give the app the read scopes of the streams you want, and copy its **client ID** and **client secret**.
3. The source asks for a token at `POST /developer/v1/token` with the ID and secret as HTTP Basic, for the scopes in the **Scopes** setting, and asks again when it runs out.

Only streams whose scope is in the **Scopes** setting are read, so leave out a scope your app does not have. **Test source** asks for the first stream the scopes allow. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `production` | `production` (api.ramp.com) or `sandbox` (demo-api.ramp.com). |
| Client ID | required | Of your Ramp app. |
| Client secret | required | Kept in Studio's keystore. |
| Scopes | every read scope below | Space-separated; each stream needs its scope. |
| Start date | none | Read transactions and reimbursements changed from this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Scope | Key | Sync |
|---|---|---|---|---|
| `business` | `GET /business` | `business:read` | `id` | Full refresh |
| `users` | `/users` | `users:read` | `id` | Full refresh |
| `departments` | `/departments` | `departments:read` | `id` | Full refresh |
| `locations` | `/locations` | `locations:read` | `id` | Full refresh |
| `cards` | `/cards` | `cards:read` | `id` | Full refresh |
| `funds` | `/funds` | `funds:read` | `id` | Full refresh |
| `spend_programs` | `/spend-programs` | `spend_programs:read` | `id` | Full refresh |
| `transactions` | `/transactions` | `transactions:read` | `id` | Incremental on `updated_at` |
| `reimbursements` | `/reimbursements` | `reimbursements:read` | `id` | Incremental on `updated_at` |
| `bills` | `/bills` | `bills:read` | `id` | Full refresh |
| `vendors` | `/vendors` | `vendors:read` | `id` | Full refresh |
| `receipts` | `/receipts` | `receipts:read` | `id` | Full refresh |
| `statements` | `/statements` | `statements:read` | `id` | Full refresh |
| `transfers` | `/transfers` | `transfers:read` | `id` | Full refresh |

- Lists page by following `page.next` (a full address) with `page_size=100`.
- Transactions and reimbursements are asked for with `updated_after` from the saved cursor (or the start date).
- Amounts are read as Ramp gives them; card numbers and bank account numbers are not columns.
- Left out for now: receipt files, accounting fields and GL accounts, memos, purchase orders, custom fields and the audit log.

## Tests

- `npm test`: 14 unit tests (the config has no problems, the client credentials sign-in with Basic auth and scopes, streams by scope, error text, paging, row mapping, **Test source**, registration, the recorded API's own rules) and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse, with one 429 on the way: check, refused credentials, discover, a first sync (5,248 rows over 14 streams), new and changed data, and an incremental sync (transactions 8 and reimbursements 3; the full-refresh streams read whole, 2,569 rows in all). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Ramp's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Ramp account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
