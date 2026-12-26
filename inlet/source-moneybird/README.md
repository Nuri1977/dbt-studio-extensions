# Inlet source: Moneybird

Reads the contacts, sales invoices, estimates, purchase invoices, products, ledger accounts and tax rates of one [Moneybird](https://www.moneybird.com) administration into a warehouse, through Moneybird's REST API (`https://moneybird.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Moneybird's API documentation, in the shape it documents. This source has **not been run against a real Moneybird account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-moneybird-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Moneybird**, and fill in the form.

## Signing in

1. **API token**: in Moneybird, open your profile menu → **Developers → API tokens** and make a personal token with the Sales invoices, Documents and Settings scopes. It is sent as a bearer token.
2. **Administration ID**: the long number after `moneybird.com/` in your address when the administration is open (pasting the whole address works too).

**Test source** lists your administrations (`GET /api/v2/administrations.json`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A personal API token: in Moneybird, your profile menu → Developers → API tokens, with the Sales invoices, Documents and Settings scopes. It is sent as a bearer token. |
| Administration ID | required | The long number after moneybird.com/ in your address when the administration is open. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `id` |  |  |
| `sales_invoices` | `id` |  | Invoice lines as JSON in `details` |
| `estimates` | `id` |  |  |
| `purchase_invoices` | `id` |  | From `/documents/purchase_invoices` |
| `products` | `id` |  |  |
| `ledger_accounts` | `id` |  |  |
| `tax_rates` | `id` |  |  |

Moneybird sends ids as long numbers in text, so they are kept as text. These lists have no filter for what changed, so every stream is read whole on each sync, 100 records a page, following the `Link` header; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
