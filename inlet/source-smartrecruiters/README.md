# Inlet source: SmartRecruiters

A **SmartRecruiters** source for [Rosetta Inlet](../core): reads the jobs, candidates and users of a SmartRecruiters company through the **SmartRecruiters API** (`https://api.smartrecruiters.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from SmartRecruiters's API documentation, in the shape it documents. This source has **not been run against a real SmartRecruiters account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-smartrecruiters-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SmartRecruiters**, and fill in the form.

## Signing in

In SmartRecruiters, an administrator opens **Settings → Admin → Apps and integrations → API key** and makes a key with read access to jobs, candidates and users. It is sent in the `X-SmartToken` header. **Test source** reads one job (`GET /jobs`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A SmartRecruiters API key (SmartToken): Settings → Admin → Apps and integrations → API key. Sent in the X-SmartToken header. |
| Start date | none | Read candidates updated on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. Jobs and users are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `jobs` | `id` |  |  |
| `candidates` | `id` | `updated_on` | With their main job and status, from `updatedAfter` |
| `users` | `id` |  |  |

Lists are read 100 at a time by `pageId`. Candidates are asked for from the start date, or the newest `updated_on` already read, so status changes are picked up. Left out for now: each candidate's full application history, offers, interviews and job ads.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
