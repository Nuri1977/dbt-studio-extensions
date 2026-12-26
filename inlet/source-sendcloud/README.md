# Inlet source: Sendcloud

Reads the parcels and shipping methods of a [Sendcloud](https://www.sendcloud.com) account into a warehouse, through Sendcloud's Shipping API (`https://panel.sendcloud.sc/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Sendcloud's API documentation, in the shape it documents. This source has **not been run against a real Sendcloud account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sendcloud-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Sendcloud**, and fill in the form.

## Signing in

1. **Public key** and **Secret key**: in Sendcloud, **Settings → Integrations → Sendcloud API**, connect an integration and copy both keys. They are sent with basic auth.

**Test source** reads your user (`GET /api/v2/user`). The secret key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Public key | required | In Sendcloud, Settings → Integrations → Sendcloud API, connect an integration and copy its public key. |
| Secret key | required | Kept in Studio's keystore. The secret key of the same API integration. |
| Start date | none | Read parcels changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `parcels` | `id` | `updated_at` | Status, carrier and shipping method taken out of the parcel; items as JSON |
| `shipping_methods` | `id` |  | The methods your contract offers, with countries and prices as JSON |

Parcels are read from the start date, then only those changed since the last one read, less a day, with `updated_after`. Sendcloud writes times as `DD-MM-YYYY HH:MM:SS` with no time zone; they are read as UTC. Shipping methods are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
