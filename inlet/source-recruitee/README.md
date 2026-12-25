# Inlet source: Recruitee

A **Recruitee** source for [Rosetta Inlet](../core): reads the job offers, candidates, their placements (a candidate in an offer's pipeline) and the departments of a Recruitee company through the **Recruitee API** (`https://api.recruitee.com/c/<company id>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Recruitee's API documentation, in the shape it documents. This source has **not been run against a real Recruitee account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-recruitee-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Recruitee**, and fill in the form.

## Signing in

1. **API token**: in Recruitee, **Settings → Apps and plugins → Personal API tokens → New token**. It is sent as a Bearer token and reads what your user can see.
2. **Company ID**: the number shown above your personal API tokens.

**Test source** reads the departments. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Company ID | required | Your Recruitee company ID: Settings → Apps and plugins → Personal API tokens shows it above the tokens. |
| API token | required | Kept in Studio's keystore. Settings → Apps and plugins → Personal API tokens → New token. It reads what your Recruitee user can see. |
| Start date | none | Read candidates changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `offers` | `id` |  | Jobs and talent pools |
| `candidates` | `id` | `updated_at` | Emails, phones and tags as JSON |
| `placements` | `id` | `updated_at` | One row per candidate per offer, with the stage |
| `departments` | `id` |  |  |

An incremental sync asks for candidates changed from a minute before the newest one it has read; the warehouse keeps one row a candidate and one a placement. Offers and departments are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
