# Inlet source: Plane

Reads the projects, work items, states, labels and cycles of a [Plane](https://plane.so) workspace, on Plane Cloud or your own Plane server, into a warehouse, through Plane's REST API (`https://api.plane.so/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Plane's API documentation, in the shape it documents. This source has **not been run against a real Plane account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-plane-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Plane**, and fill in the form.

## Signing in

1. **Workspace slug**: the part after `app.plane.so/` in your address.
2. **API key**: in Plane, **Workspace settings → API tokens**, create a token. It is sent as the `X-API-Key` header.
3. **API address**: leave it for Plane Cloud; for your own server, its address.

**Test source** reads your own user (`GET /api/v1/users/me/`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Workspace slug | required | The workspace part of your Plane address, as in app.plane.so/<slug>/. |
| API key | required | Kept in Studio's keystore. In Plane, Workspace settings → API tokens (or Profile settings → Personal access tokens), create a token. It reads what your user can see. |
| API address | `https://api.plane.so` | Leave as it is for Plane Cloud; for your own Plane server, its address. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` |  | The projects your user can see |
| `work_items` | `id` |  | Every project's work items; state, parent and project as IDs, assignees and labels as JSON lists of IDs |
| `states` | `id` |  | Join to work_items.state for the state's name and group |
| `labels` | `id` |  |  |
| `cycles` | `id` |  |  |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page with Plane's page cursor; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
