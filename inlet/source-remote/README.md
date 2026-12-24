# Inlet source: Remote

A **Remote** (remote.com) source for [Rosetta Inlet](../core): reads the employments, time off, expenses and incentives of a Remote company through the **Remote API v1** (`https://gateway.remote.com/v1`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Remote's API documentation, in the shape it documents. This source has **not been run against a real Remote account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-remote-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Remote**, and fill in the form.

## Signing in

1. **API token**: in Remote, **Company settings → Integrations & API → API tokens → Generate token**. It is sent as a Bearer token and reads the whole company.
2. **Environment**: production, or sandbox for a token made in the Remote sandbox.

**Test source** reads the first employment (`GET /employments`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Remote company API token: Company settings → Integrations & API → API tokens. |
| Environment | `production` | production for your real Remote company; sandbox for the Remote sandbox (gateway.remote-sandbox.com). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employments` | `id` |  | Archived ones too |
| `timeoff` | `id` |  | Days as JSON |
| `expenses` | `id` | `expense_date` | Amounts in cents |
| `incentives` | `id` |  |  |

Lists are read 100 to a page. Remote's expense list has no date filter, so each incremental sync reads it again and keeps the expenses dated from 30 days before the newest expense date already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
