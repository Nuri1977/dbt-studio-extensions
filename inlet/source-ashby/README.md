# Inlet source: Ashby

An **Ashby** source for [Rosetta Inlet](../core): reads the candidates, applications, jobs, offers, users, departments, locations and sources of an Ashby recruiting account through the **Ashby API** (`https://api.ashbyhq.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Ashby's API documentation, in the shape it documents. This source has **not been run against a real Ashby account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-ashby-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Ashby**, and fill in the form.

## Signing in

1. **API key**: in Ashby, **Admin → Integrations → API Keys**. Give the key read permission on candidates, jobs, offers and the organization. It is sent with Basic auth, as the user name with no password.

**Test source** asks Ashby about the key (`POST /apiKey.info`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An Ashby API key with read access: Admin → Integrations → API Keys. Give it the candidates, jobs, offers and organization read permissions. |
| Start date | none | Read applications made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `candidates` | `id` |  | Emails, phone numbers, links and tags as JSON |
| `applications` | `id` | `created_at` | Candidate, job, stage and source as columns |
| `jobs` | `id` |  | Hiring team and openings as JSON |
| `offers` | `id` |  | The latest version as JSON, with its start date and salary |
| `users` | `id` |  |  |
| `departments` | `id` |  |  |
| `locations` | `id` |  |  |
| `sources` | `id` |  |  |

Every call is a POST with a JSON body. Lists are read 100 to a page with Ashby's cursor. An incremental sync reads applications made since a day before the newest one it has read, so later changes to an older application come with a full refresh.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
