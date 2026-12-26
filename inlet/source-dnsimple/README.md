# Inlet source: DNSimple

Reads the domains, DNS zones with their records, and SSL certificates of a [DNSimple](https://dnsimple.com) account into a warehouse, through DNSimple's REST API (`https://api.dnsimple.com/v2`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from DNSimple's API documentation, in the shape it documents. This source has **not been run against a real DNSimple account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-dnsimple-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → DNSimple**, and fill in the form.

## Signing in

1. **Access token**: in DNSimple, **Account → Access tokens → New access token**. It is sent as `Authorization: Bearer <token>`.
2. **Account ID**: the number after `/a/` in your DNSimple address.
3. **Sandbox**: switch on to read `api.sandbox.dnsimple.com` with a sandbox token.

**Test source** counts the account's domains. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. In DNSimple, Account → Access tokens → New access token (an account token reads that one account). |
| Account ID | required | The number in your DNSimple address after /a/, such as 1385 in dnsimple.com/a/1385/domains. |
| Sandbox | `false` | Read the DNSimple sandbox (api.sandbox.dnsimple.com) instead of production. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `domains` | `id` |  | Domains, their state, renewal and expiry |
| `zones` | `id` |  |  |
| `zone_records` | `id` |  | Records of each zone; regions as JSON |
| `certificates` | `id` |  | SSL certificates of each domain, with alternate names as JSON (no private keys) |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
