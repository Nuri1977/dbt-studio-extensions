# Inlet source: Pleo

A **Pleo** source for [Rosetta Inlet](../core): reads the employees, tag groups, tags, export jobs and export items (the accounting entries as Pleo exports them) of a Pleo company through **Pleo's Employees, Tags and Export APIs** (`https://external.pleo.io`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Pleo's API documentation, in the shape it documents. This source has **not been run against a real Pleo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pleo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pleo**, and fill in the form.

## Signing in

1. **API key**: in Pleo, **Settings → Integrations → API**, create a key with the read scopes `users:read`, `tag-groups:read`, `tags:read` and `export:read` (or ask your Pleo contact for one). It is sent with HTTP Basic (the key as the user, no password).
2. **Company ID**: only for a key that sees more than one company; leave it empty otherwise.
3. **Environment**: `production`, or `staging` for Pleo's test environment.

**Test source** reads the first employee (`GET /v2/employees`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Pleo API key with read scopes (users:read, tag-groups:read, tags:read, export:read): Settings → Integrations → API → Create API key, or from your Pleo contact. |
| Company ID | none | The Pleo company to read, for a key that sees more than one (an organization). Empty for the key's own company. |
| Environment | `production` | production (external.pleo.io) or staging (external.staging.pleo.io). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  |  |
| `tag_groups` | `id` |  |  |
| `tags` | `id` |  | Archived tags too |
| `export_jobs` | `id` |  | With the whole job as JSON |
| `export_items` | `id` |  | Per export job, with the whole item as JSON |

Lists are read 100 to a page with Pleo's cursors. Pleo's APIs do not filter these lists by change time, so every stream is read in full each sync. Pleo documents the export items' fields per accounting system, so the stream keeps the whole item as JSON beside a few columns.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
