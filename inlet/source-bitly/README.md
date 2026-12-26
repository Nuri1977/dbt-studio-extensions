# Inlet source: Bitly

Reads the organizations, groups, short links (bitlinks), campaigns, channels and QR codes of a [Bitly](https://bitly.com) account into a warehouse, through Bitly's REST API (`https://api-ssl.bitly.com/v4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Bitly's API documentation, in the shape it documents. This source has **not been run against a real Bitly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bitly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Bitly**, and fill in the form.

## Signing in

1. **Access token**: in Bitly, **Settings → Developer settings → API → Generate token**. It reads the groups you belong to.

**Test source** reads your own user. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. In Bitly, Settings → Developer settings → API → Generate token. It reads the groups you belong to. |
| Start date | none | Read links created on or after this day (YYYY-MM-DD). Empty for every link. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `organizations` | `guid` |  | Organizations you belong to, with their plan |
| `groups` | `guid` |  | Groups |
| `bitlinks` | `id` | `created_at` | Short links of each group, with their long URL, tags and campaigns |
| `campaigns` | `guid` |  | Campaigns |
| `channels` | `guid` |  | Campaign channels |
| `qr_codes` | `qrcode_id` |  | QR codes of each group |

Links are read group by group with Bitly's `created_after` filter, from an hour before the newest one read, following `pagination.next`; the other streams are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
