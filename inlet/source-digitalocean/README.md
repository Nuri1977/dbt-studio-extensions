# Inlet source: DigitalOcean

A **DigitalOcean** source for [Rosetta Inlet](../core): reads the droplets, volumes, managed databases, App Platform apps, domains, projects and actions of a DigitalOcean team through the **DigitalOcean API v2** (`https://api.digitalocean.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from DigitalOcean's API documentation, in the shape it documents. This source has **not been run against a real DigitalOcean account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-digitalocean-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → DigitalOcean**, and fill in the form.

## Signing in

1. **Personal access token**: make one in **API → Tokens → Generate New Token**, with read scope (or custom scopes that read droplets, volumes, databases, apps, domains, projects and actions). It is sent as a Bearer token and reads the team it was made in.

**Test source** reads the account (`GET /v2/account`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A DigitalOcean personal access token with read scope: API → Tokens → Generate New Token. |
| Actions from | `2024-01-01` | The first sync keeps actions started on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `droplets` | `id` |  |  |
| `volumes` | `id` |  |  |
| `databases` | `id` |  |  |
| `apps` | `id` |  | App Platform apps; `name` from the app spec |
| `domains` | `name` |  | Keyed on the domain name; zone files are not read |
| `projects` | `id` |  |  |
| `actions` | `id` | `started_at` | Droplet, volume and other actions |

Lists are read 200 to a page, following `links.pages.next`. The actions list has no date filter and comes newest first, so each incremental sync reads it again and keeps the actions started from a day before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
