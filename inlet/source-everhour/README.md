# Inlet source: Everhour

An **Everhour** source for [Rosetta Inlet](../core): reads the time records, projects, tasks, clients and team members of an Everhour team through the **Everhour API** (`api.everhour.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Everhour's API documentation, in the shape it documents. This source has **not been run against a real Everhour account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-everhour-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Everhour**, and fill in the form.

## Signing in

**API key**: in Everhour, **Settings → My profile → Application access**. It is sent in the `X-Api-Key` header. An admin's key reads the whole team's time; a member's key reads less.

**Test source** reads your own user (`GET /users/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Everhour → your profile (Settings → My profile) → Application access → API key. Admins see the whole team. |
| Start date | required | Read time records from this day on (YYYY-MM-DD). |
| Days read again | `7` | Each sync reads time records of this many days before the newest day already read again, as time can be changed later. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `time_records` | `id` | `date` | Seconds per record; one row per user, task and day |
| `projects` | `id` |  | Archived projects too |
| `tasks` | `id` |  | One project at a time; estimates and spent time in seconds |
| `clients` | `id` |  |  |
| `users` | `id` |  |  |

Time records are read by day, from the start date to today. As time can be logged or changed after the day, each sync reads the last 7 days before the newest day it has (**Days read again**) once more; rows with the same id are replaced, not doubled.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
