# Inlet source: Lattice

A **Lattice** source for [Rosetta Inlet](../core): reads the people, departments, goals, review cycles, feedback and check-in updates of a Lattice company through the **Lattice API v1** (`https://api.latticehq.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lattice's API documentation, in the shape it documents. This source has **not been run against a real Lattice account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lattice-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lattice**, and fill in the form.

## Signing in

1. **API key**: a Lattice admin makes one in **Admin → Settings → API keys**. It is sent as a Bearer token and reads the whole company.

**Test source** reads the first person (`GET /users`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Lattice API key: Admin → Settings → API keys (a Lattice admin makes it). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  | Every status, deactivated people included |
| `departments` | `id` |  |  |
| `goals` | `id` |  | Owners as JSON |
| `review_cycles` | `id` |  |  |
| `feedbacks` | `id` |  |  |
| `updates` | `id` | `created_at` | Answers as JSON |

Lists are read 100 to a page, following each page's cursor. Lattice's lists have no date filter, so each incremental sync reads the updates list again and keeps those created from a week before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
