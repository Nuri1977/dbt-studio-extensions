# Inlet source: Kit

A **Kit** (formerly ConvertKit) source for [Rosetta Inlet](../core): reads the subscribers, tags, forms, sequences and broadcasts of a Kit account through the **Kit API v4** (`https://api.kit.com/v4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Kit's API documentation, in the shape it documents. This source has **not been run against a real Kit account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-kit-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Kit**, and fill in the form.

## Signing in

In Kit, open **Settings → Developer → API keys → Add a new key** and copy the v4 key. It is sent in the `X-Kit-Api-Key` header; older v3 keys and secrets do not work with v4. **Test source** reads the account (`GET /account`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A v4 API key: Settings → Developer → API keys → Add a new key. Sent in the X-Kit-Api-Key header. |
| Start date | none | Read subscribers who joined on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. The other streams are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `subscribers` | `id` | `created_at` | Every state (status=all), from `created_after` |
| `tags` | `id` |  |  |
| `forms` | `id` |  | Archived forms too |
| `sequences` | `id` |  |  |
| `broadcasts` | `id` |  |  |

Lists are read 500 at a time by cursor (`after`). Subscribers are asked for from the start date, or the newest `created_at` already read, oldest first. A subscriber's later changes (state, custom fields) are picked up on a full refresh. Left out for now: tag and sequence memberships, purchases and custom field definitions.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
