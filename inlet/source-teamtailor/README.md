# Inlet source: Teamtailor

A **Teamtailor** source for [Rosetta Inlet](../core): reads the candidates, job applications, jobs, stages, users, departments and locations of a Teamtailor company through the **Teamtailor API** (`https://api.teamtailor.com/v1`, or `api.na.teamtailor.com` in North America).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Teamtailor's API documentation, in the shape it documents. This source has **not been run against a real Teamtailor account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-teamtailor-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Teamtailor**, and fill in the form.

## Signing in

1. **API key**: in Teamtailor, **Settings → Integrations → API keys**, with **Read** access (an **Admin** key also reads users).
2. **Region**: `eu` for most accounts, `na` for accounts in North America.

The key is sent as `Authorization: Token token=…`, with `X-Api-Version: 20240404`. **Test source** reads the company (`GET /v1/company`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Teamtailor API key with Read access (Admin scope to read users): Settings → Integrations → API keys. |
| Region | `eu` | Where your Teamtailor account lives: eu (api.teamtailor.com) or na (api.na.teamtailor.com). |
| Start date | none | Read candidates and applications changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `candidates` | `id` | `updated_at` | Tags as JSON |
| `job_applications` | `id` | `updated_at` | Candidate, job and stage ids from the relationships |
| `jobs` | `id` |  | Department and location ids; the careers page link |
| `stages` | `id` |  | The job each stage belongs to |
| `users` | `id` |  |  |
| `departments` | `id` |  |  |
| `locations` | `id` |  |  |

Teamtailor's attribute names are kebab case (`first-name`); the columns use snake case (`first_name`). Lists are read 30 to a page, Teamtailor's largest, by following `links.next`. An incremental sync reads candidates and applications changed since a day before the newest one it has read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
