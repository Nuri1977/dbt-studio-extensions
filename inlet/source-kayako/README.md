# Inlet source: Kayako

A **Kayako** source for [Rosetta Inlet](../core): reads the cases, users, organizations, teams and brands of a Kayako help desk through the **Kayako REST API** (`<subdomain>.kayako.com/api/v1`). Kayako Classic, with its older API, is not covered.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Kayako's API documentation, in the shape it documents. This source has **not been run against a real Kayako account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-kayako-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Kayako**, and fill in the form.

## Signing in

1. **Help desk address**: such as `acme.kayako.com`, or just `acme`.
2. **Agent email** and **Password**: a Kayako agent or admin. They are sent with Basic sign-in, so the source sees what that agent sees.

**Test source** lists the teams (`GET /api/v1/teams.json`). The password is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Help desk address | required | Your Kayako address, such as acme.kayako.com, or just acme. |
| Agent email | required | The email address of a Kayako agent or admin. |
| Password | required | Kept in Studio's keystore. That agent's Kayako password. The agent sees what this source reads, so an admin sees everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `cases` | `id` |  | Status, priority, type, people and teams as ids; trashed cases too |
| `users` | `id` |  | Agents and customers, with the primary email |
| `organizations` | `id` |  | With their email domains |
| `teams` | `id` |  |  |
| `brands` | `id` |  |  |

Every stream is read whole on each sync, 100 to a page, following `next_url`. Kayako's lists have no filter on the change time, so a large help desk takes a while to read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
