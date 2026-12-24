# Inlet source: Zendesk Sell

A **Zendesk Sell** source for [Rosetta Inlet](../core): reads the contacts, leads, deals, tasks, users, pipelines and stages of a Zendesk Sell account through the **Sell Core API v2** (`https://api.getbase.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zendesk Sell's API documentation, in the shape it documents. This source has **not been run against a real Zendesk Sell account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zendesk-sell-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zendesk Sell**, and fill in the form.

## Signing in

In Zendesk Sell, open **Settings → Integrations → OAuth → Access Tokens** and add a personal access token (the read scope is enough). It is sent as a bearer token and reads what its user can see. **Test source** reads the token's user (`GET /users/self`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. |

## Streams

| Stream | Key | Notes |
|---|---|---|
| `contacts` | `id` | People and organizations |
| `leads` | `id` | |
| `deals` | `id` | |
| `tasks` | `id` | |
| `users` | `id` | |
| `pipelines` | `id` | |
| `stages` | `id` | Deal stages |

Every stream is read whole on each sync (100 to a page): the Sell Core API has no filter by update time.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
