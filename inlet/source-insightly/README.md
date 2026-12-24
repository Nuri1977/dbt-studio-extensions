# Inlet source: Insightly

An **Insightly** source for [Rosetta Inlet](../core): reads the contacts, organisations, opportunities, leads, projects, tasks and users of an Insightly CRM through the **Insightly API v3.1** (`https://api.<pod>.insightly.com/v3.1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Insightly's API documentation, in the shape it documents. This source has **not been run against a real Insightly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-insightly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Insightly**, and fill in the form.

## Signing in

In Insightly, click your profile picture → **User settings** and copy the **API key**. Beside it is your **API URL**, such as `https://api.na1.insightly.com/v3.1`: the **pod** is the part after `api.` (`na1`); the form also takes the whole URL. The key is sent with HTTP Basic (the key as the user, an empty password) and reads what its user can see.

**Test source** reads the key's user (`GET /Users/Me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Pod | `na1` | From your API URL, such as `na1`, `eu1` or `au1`. |
| Start date | none | Read records updated on or after this day. Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `id` | `updated_at` | With custom fields and tag names |
| `organisations` | `id` | `updated_at` | |
| `opportunities` | `id` | `updated_at` | |
| `leads` | `id` | `updated_at` | |
| `projects` | `id` | `updated_at` | |
| `tasks` | `id` | `updated_at` | |
| `users` | `id` | | |

Records are read 500 to a page through the `/Search` lists; each incremental sync asks for records updated after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
