# Inlet source: Capsule CRM

Reads the people and organisations (parties), opportunities, projects, tasks, users, pipelines and milestones of a [Capsule CRM](https://capsulecrm.com) account into a warehouse, through Capsule's REST API (`https://api.capsulecrm.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Capsule's API documentation, in the shape it documents. This source has **not been run against a real Capsule account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-capsule-crm-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Capsule CRM**, and fill in the form.

## Signing in

1. **API token**: in Capsule, open your name → **My Preferences → API Authentication Tokens**, and generate a new token. It reads what your user can see.

**Test source** reads your own user. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A personal access token: in Capsule, My Preferences → API Authentication Tokens → Generate new API token. It reads what your user can see. |
| Start date | none | Read parties, opportunities and projects changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `parties` | `id` | `updated_at` | People and organisations; `type` says which. Emails, phones, addresses, tags and custom fields as JSON |
| `opportunities` | `id` | `updated_at` | Deals with their milestone, value and expected close day |
| `projects` | `id` | `updated_at` | Projects (called kases in the API) |
| `tasks` | `id` |  | Open, completed and pending tasks |
| `users` | `id` |  | Users of the account |
| `pipelines` | `id` |  | Sales pipelines |
| `milestones` | `id` |  | Pipeline milestones (stages) |

Parties, opportunities and projects are read with Capsule's `since` filter from an hour before the last change read, so each sync reads only what changed; the other streams are small and read whole. Lists are read 100 rows a page, following the `Link` header.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
