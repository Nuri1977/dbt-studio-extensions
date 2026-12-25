# Inlet source: Tidio

Reads the contacts, operators, departments and tickets of a [Tidio](https://www.tidio.com) project into a warehouse, through the Tidio OpenAPI (`https://api.tidio.com`, version 1).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Tidio's API documentation, in the shape it documents. This source has **not been run against a real Tidio account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-tidio-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Tidio**, and fill in the form.

## Signing in

1. **Client ID** and **Client secret**: in Tidio, **Settings → Developer → OpenAPI**, on a plan that includes it. They are sent in the `X-Tidio-Openapi-Client-Id` and `X-Tidio-Openapi-Client-Secret` headers.

**Test source** lists your operators. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The client ID of your Tidio OpenAPI keys: in Tidio, Settings → Developer → OpenAPI (on plans that include it). |
| Client secret | required | Kept in Studio's keystore. The client secret shown with the same keys. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `id` |  | Custom properties as JSON |
| `operators` | `id` |  |  |
| `departments` | `id` |  |  |
| `tickets` | `id` |  | The contact, operator and department as IDs |

Contacts and tickets are paged with the cursor Tidio answers. The OpenAPI has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
