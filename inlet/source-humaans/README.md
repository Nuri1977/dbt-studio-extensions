# Inlet source: Humaans

Reads the people, job roles, time away, locations and companies of a [Humaans](https://humaans.io) workspace into a warehouse, through Humaans's REST API (`https://app.humaans.io/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Humaans's API documentation, in the shape it documents. This source has **not been run against a real Humaans account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-humaans-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Humaans**, and fill in the form.

## Signing in

1. **API access token**: in Humaans, **Settings → API access tokens**, with the `private:read` and `public:read` scopes (an admin can make one). It is sent as a bearer token.

**Test source** reads who the token belongs to (`GET /api/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API access token | required | Kept in Studio's keystore. An access token: in Humaans, Settings → API access tokens, with the private:read and public:read scopes. It is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `people` | `id` |  | Working days and teams as JSON |
| `job_roles` | `id` |  | Each person's titles over time |
| `time_away` | `id` |  | Leave requests and their status |
| `locations` | `id` |  |  |
| `companies` | `id` |  |  |

Columns are named in snake case (`firstName` becomes `first_name`). Every stream is read whole on each sync, 250 records a page; the warehouse keeps one row a record. Compensation and bank details are left out on purpose.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
