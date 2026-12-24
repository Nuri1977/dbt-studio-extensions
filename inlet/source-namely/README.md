# Inlet source: Namely

A **Namely** source for [Rosetta Inlet](../core): reads the employee profiles, groups, group types and job titles of a Namely company through the **Namely API v1** (`https://<company>.namely.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Namely's API documentation, in the shape it documents. This source has **not been run against a real Namely account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-namely-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Namely**, and fill in the form.

## Signing in

1. **Company**: the first part of your Namely address (`acme` for `acme.namely.com`); a whole address is fine too.
2. **Access token**: in Namely, open your profile, then **API → Personal access tokens → New access token**. It reads what its owner may see, and is sent as a Bearer token.

**Test source** reads the token owner's profile (`GET /profiles/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Company | required | The first part of your Namely address: acme for acme.namely.com. |
| Access token | required | Kept in Studio's keystore. A personal access token: your profile → API → Personal access tokens (its owner needs to see the profiles to read). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `profiles` | `id` | `updated_at` | Inactive people too; the first manager in reports_to_id |
| `groups` | `id` |  |  |
| `group_types` | `id` |  |  |
| `job_titles` | `id` |  |  |

Lists are read 50 to a page. Namely's profile list has no change-time filter, so each incremental sync reads it again and keeps the profiles changed since a day before the newest change already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
