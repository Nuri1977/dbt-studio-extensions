# Inlet source: Fastly

A **Fastly** source for [Rosetta Inlet](../core): reads the services, daily traffic stats per service, TLS certificates, TLS domains and audit events of a Fastly account through the **Fastly API** (`https://api.fastly.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Fastly's API documentation, in the shape it documents. This source has **not been run against a real Fastly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-fastly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Fastly**, and fill in the form.

## Signing in

1. **API token**: make one in **Account → Personal profile → API tokens**, with the `global:read` scope. It is sent in the `Fastly-Key` header.

**Test source** reads the token's user (`GET /current_user`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Fastly API token with the global:read scope: Account → Personal profile → API tokens. |
| Stats and events from | `2024-01-01` | The first sync reads daily stats and audit events from this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `services` | `id` |  |  |
| `service_stats` | `service_id`, `start_time` | `start_time` | One row per service per day (`by=day`), keyed on the service and the day |
| `tls_certificates` | `id` |  |  |
| `tls_domains` | `id` |  | The certificates that cover each domain as JSON |
| `events` | `id` | `created_at` | The account's audit log |

Services are read 100 to a page; the TLS lists and the audit log follow JSON:API's `links.next`. Each incremental sync reads the stats of the last two days again, so today's counts, still growing, are written again with their final numbers.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
