# Inlet source: Instatus

Reads the status pages, components, incidents and maintenances of an [Instatus](https://instatus.com) account into a warehouse, through Instatus's REST API (`https://api.instatus.com`). Subscribers are left out.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Instatus's API documentation, in the shape it documents. This source has **not been run against a real Instatus account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-instatus-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Instatus**, and fill in the form.

## Signing in

1. **API key**: in Instatus, your avatar → **User settings → Developer settings**. It is sent as `Authorization: Bearer <key>`.

**Test source** counts your status pages. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Instatus, your avatar → User settings → Developer settings: your API key. It reads every status page you can manage. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `pages` | `id` |  | Status pages and their overall status |
| `components` | `id` |  | Components of each page and their status |
| `incidents` | `id` |  | Incidents of each page, with affected components and updates as JSON |
| `maintenances` | `id` |  | Planned maintenances of each page: start, length in minutes, components and updates as JSON |

The API has no filter for what changed, so every stream is read whole on each sync, incidents and maintenances 100 a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
