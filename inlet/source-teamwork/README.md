# Inlet source: Teamwork

A **Teamwork.com** source for [Rosetta Inlet](../core): reads the projects, tasks, milestones, time entries, people and companies of a Teamwork site through the **Teamwork Projects API v3** (`https://<site>.teamwork.com/projects/api/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Teamwork's API documentation, in the shape it documents. This source has **not been run against a real Teamwork site yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-teamwork-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Teamwork**, and fill in the form.

## Signing in

1. **Site**: your Teamwork address, such as `acme.teamwork.com` (or just `acme`); a site on `teamwork.eu` or a custom domain takes the full address.
2. **API key**: in Teamwork, click your profile picture → **Edit my details → API & Mobile** and show your token. It is sent with HTTP Basic (the key as the user) and reads what its user can see.

**Test source** reads the key's user (`GET /me.json`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site | required | `acme.teamwork.com`, `acme` or a full address. |
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read projects, tasks and time entries updated on or after this day. Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` | `updated_at` | Every status, archived too |
| `tasks` | `id` | `updated_at` | Completed tasks too |
| `milestones` | `id` | | |
| `time_entries` | `id` | `updated_at` | Logged time |
| `people` | `id` | | |
| `companies` | `id` | | |

Lists are read 500 to a page; each incremental sync asks for records updated after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
