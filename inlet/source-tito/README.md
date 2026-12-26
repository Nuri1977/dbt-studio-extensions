# Inlet source: Tito

Reads the registrations, tickets and releases of the [Tito](https://ti.to) events you list into a warehouse, through Tito's Admin API (`https://api.tito.io/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Tito's API documentation, in the shape it documents. This source has **not been run against a real Tito account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-tito-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Tito**, and fill in the form.

## Signing in

1. **API token**: in Tito, **Account → Settings → API access**, create a secret token. It is sent as `Authorization: Token token=<token>`.
2. **Account slug** and **Event slugs**: from your event addresses, `ti.to/<account>/<event>`. List several events with commas.

**Test source** calls `GET /v3/hello`. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Tito secret API token: in Tito, Account → Settings → API access, create a token. |
| Account slug | required | The account part of your event addresses, as in ti.to/<account>/<event>. |
| Event slugs | required | The events to read, comma-separated, as in ti.to/<account>/<event>. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `registrations` | `id` |  | One row an order, with an `event` column for the event slug |
| `tickets` | `id` |  | One row a ticket; answers to questions in `responses` as JSON |
| `releases` | `id` |  | Ticket types and their prices |

Each listed event is read on its own, 100 records a page. The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
