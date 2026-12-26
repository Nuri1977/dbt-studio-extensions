# Inlet source: Render

Reads the services with their deploys and custom domains, the workspaces, the Postgres and Key Value instances, and the projects of a [Render](https://render.com) account into a warehouse, through Render's REST API (`https://api.render.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Render's API documentation, in the shape it documents. This source has **not been run against a real Render account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-render-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Render**, and fill in the form.

## Signing in

1. **API key**: in the Render dashboard, **Account Settings → API Keys → Create API Key**. It reads every workspace you belong to.

**Test source** counts your workspaces. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In the Render dashboard, Account Settings → API Keys → Create API Key. It reads every workspace you belong to. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `services` | `id` |  | Web services, static sites, workers and cron jobs, with their details as JSON |
| `deploys` | `id` |  | Deploys of each service, with the commit or image as JSON |
| `custom_domains` | `id` |  | Custom domains of each service |
| `owners` | `id` |  | Workspaces (owners) you belong to |
| `postgres` | `id` |  | Postgres instances |
| `key_value` | `id` |  | Key Value instances |
| `projects` | `id` |  | Projects |

Every stream is read whole on each sync, 100 rows a page, following the `cursor` of the last item of each page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
