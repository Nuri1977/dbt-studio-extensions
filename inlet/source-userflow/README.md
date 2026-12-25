# Inlet source: Userflow

Reads the users, groups (companies), content (flows, checklists and launchers) and content sessions of a [Userflow](https://userflow.com) environment into a warehouse, through Userflow's REST API (`https://api.userflow.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Userflow's API documentation, in the shape it documents. This source has **not been run against a real Userflow account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-userflow-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Userflow**, and fill in the form.

## Signing in

1. **API key**: in Userflow, **Settings → API**, create a key for the environment to read (production or staging). It is sent as a bearer token, with the API version header `Userflow-Version: 2020-01-03`.

**Test source** lists one user (`GET /users`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A secret API key of the environment to read: in Userflow, Settings → API, create a key (it starts with ak_). It is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  | Name, email and sign-up time taken out of the attributes; all attributes as JSON |
| `groups` | `id` |  | All attributes as JSON |
| `content` | `id` |  | Flows, checklists and launchers |
| `content_sessions` | `id` |  | One row a user's run through a piece of content; how far they got |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
