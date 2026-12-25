# Inlet source: Heroku

A **Heroku** source for [Rosetta Inlet](../core): reads the apps, releases, dynos, add-ons, pipelines and teams that a Heroku account can see, through the **Heroku Platform API** (`https://api.heroku.com`, version 3).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Heroku's API documentation, in the shape it documents. This source has **not been run against a real Heroku account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-heroku-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Heroku**, and fill in the form.

## Signing in

1. **API key**: copy it from **Account settings → API Key**, or make a long-lived authorization with `heroku authorizations:create`. It is sent as a Bearer token and reads what that account can see.

**Test source** reads the account (`GET /account`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key or authorization token | required | Kept in Studio's keystore. A Heroku API key (Account settings → API Key) or an authorization made with heroku authorizations:create. |
| Releases from | `2024-01-01` | The first sync keeps releases made on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `apps` | `id` |  |  |
| `releases` | `id` | `created_at` | Read per app |
| `dynos` | `id` |  | Read per app; the dynos running now |
| `addons` | `id` |  |  |
| `pipelines` | `id` |  |  |
| `teams` | `id` |  |  |

Lists are read 1,000 to a page with the `Range` header, following each answer's `Next-Range`. Heroku's release lists have no date filter, so each incremental sync reads every app's releases again and keeps those made from a day before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
