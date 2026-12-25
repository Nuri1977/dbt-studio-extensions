# Inlet source: Sanity

A **Sanity** source for [Rosetta Inlet](../core): reads the documents and assets of a Sanity dataset with GROQ queries through the **Sanity HTTP API** (`https://<project>.api.sanity.io/v2021-10-21`), and the project's datasets.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Sanity's API documentation, in the shape it documents. This source has **not been run against a real Sanity account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sanity-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Sanity**, and fill in the form.

## Signing in

1. **Project ID** and **Dataset**: on the project's page in **sanity.io/manage** (also `projectId` and `dataset` in `sanity.config`).
2. **API token**: **sanity.io/manage → the project → API → Tokens → Add API token**, with the **Viewer** role. It is sent as a Bearer token; with it, drafts are read too.

**Test source** counts the dataset's documents (`count(*)`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Project ID | required | On the project's page in sanity.io/manage, or projectId in sanity.config. |
| Dataset | `production` | The dataset to read documents and assets from. |
| API token | required | Kept in Studio's keystore. A token with the Viewer role: sanity.io/manage → the project → API → Tokens → Add API token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `documents` | `id` | `updated_at` | Every document but Sanity's own (`sanity.*` types), drafts included (`is_draft`); each whole as JSON in `document` |
| `assets` | `id` |  | Images and files |
| `datasets` | `name` |  | The project's datasets, from the management API |

Documents and assets are read 1,000 at a time, ordered by `_id` and going on after the last `_id` read. Each incremental sync asks only for documents changed since the newest change already read (`_updatedAt >= $since`). Deleted documents are not seen; a full refresh drops them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
