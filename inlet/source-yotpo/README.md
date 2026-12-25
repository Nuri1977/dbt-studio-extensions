# Inlet source: Yotpo

A **Yotpo** source for [Rosetta Inlet](../core): reads the reviews and products of a Yotpo store through the **Yotpo API v1** (`https://api.yotpo.com/v1/apps/<app key>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Yotpo's API documentation, in the shape it documents. This source has **not been run against a real Yotpo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-yotpo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Yotpo**, and fill in the form.

## Signing in

1. **App key** and **Secret key**: in Yotpo, **Settings → General Settings → API credentials**.

Yotpo takes no key on its own: [hooks.js](hooks.js) trades the two for a token (`POST /oauth/token`) and sends it as the `utoken` query parameter, asking for a new one every 12 hours. **Test source** reads the first product. The secret key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| App key | required | The store ID (app key): in Yotpo, Settings → General Settings → API credentials. |
| Secret key | required | Kept in Studio's keystore. The API secret shown beside it. |
| Start date | none | Read reviews changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `reviews` | `id` | `updated_at` | Deleted and archived reviews included; custom fields as JSON |
| `products` | `id` |  | Scores and review counts as Yotpo keeps them |

Lists are read 100 to a page. Reviews are asked for with `since_updated_at`, from a day before the newest change read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
