# Inlet source: Bunny.net

Reads the pull zones (CDN), storage zones, Stream video libraries and DNS zones of a [Bunny.net](https://bunny.net) account into a warehouse, through bunny.net's core REST API (`https://api.bunny.net`). Passwords and API keys in those records are left out.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Bunny.net's API documentation, in the shape it documents. This source has **not been run against a real Bunny.net account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bunny-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Bunny.net**, and fill in the form.

## Signing in

1. **Account API key**: in the bunny.net dashboard, **Account settings → API key**. It is sent as the `AccessKey` header. A storage zone password does not work here.

**Test source** counts your pull zones. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account API key | required | Kept in Studio's keystore. In the bunny.net dashboard, Account settings → API key: the key of your account (not a storage zone password). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `pull_zones` | `id` |  | CDN pull zones: origin, hostnames as JSON, this month's bandwidth and charges |
| `storage_zones` | `id` |  | Storage zones: region, replicas, space used and files stored (passwords left out) |
| `video_libraries` | `id` |  | Stream libraries: videos, traffic and storage used (API keys left out) |
| `dns_zones` | `id` |  | DNS zones with their records as JSON |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
