# Inlet source: Factorial

A **Factorial** source for [Rosetta Inlet](../core): reads the employees, teams, locations, time off and attendance shifts of a Factorial company through **Factorial's API** (`https://api.factorialhr.com/api/<version>/resources`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Factorial's API documentation, in the shape it documents. This source has **not been run against a real Factorial account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-factorial-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Factorial**, and fill in the form.

## Signing in

1. **API key**: in Factorial, **Settings → Integrations → API keys → New API key** (an admin can make one). It is sent in the `x-api-key` header.
2. **API version**: the dated version to call; the default is the one this source was written for.

**Test source** reads the first employee. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Factorial, Settings → Integrations → API keys → New API key (an admin can make one). It reads what the company admin can see. |
| API version | `2025-01-01` | The dated version of the Factorial API to call, as in its reference. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  | No personal or pay fields |
| `teams` | `id` |  | Member and lead ids as JSON |
| `locations` | `id` |  |  |
| `leave_types` | `id` |  |  |
| `leaves` | `id` |  | Duration as JSON |
| `shifts` | `id` |  | Clock-in and clock-out as Factorial gives them |

Every stream is read whole on each sync, a page of 100 at a time.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
