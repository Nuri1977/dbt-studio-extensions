# Inlet source: Raygun

Reads the applications, error groups, deployments, customers and real user monitoring pages of a [Raygun](https://raygun.com) account into a warehouse, through Raygun's REST API (`https://api.raygun.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Raygun's API documentation, in the shape it documents. This source has **not been run against a real Raygun account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-raygun-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Raygun**, and fill in the form.

## Signing in

1. **Personal access token**: in Raygun, your name → **My settings → Personal Access Tokens**, with read access to applications, error groups, deployments, customers and pages.

**Test source** reads your first application. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. In Raygun, your name → My settings → Personal Access Tokens: a token with read access to applications, error groups, deployments, customers and pages. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `applications` | `identifier` |  | Applications |
| `error_groups` | `identifier` |  | Error groups of each application, with their status and last time seen |
| `deployments` | `identifier` |  | Deployments of each application |
| `customers` | `identifier` |  | Customers (users) seen by each application |
| `pages` | `identifier` |  | Pages seen by real user monitoring in each application |

Every stream is read whole on each sync, application by application, 100 rows a page with `count` and `offset`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
