# Inlet source: Rollbar

A **Rollbar** source for [Rosetta Inlet](../core): reads items, occurrences, deploys and environments of a Rollbar project and, with an account access token, the account's projects, teams, users and team memberships through the **Rollbar API v1 (`https://api.rollbar.com/api/1`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Rollbar's API reference, in the shape it documents. This source has **not been run against a real Rollbar project yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-rollbar-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Rollbar**, and fill in the form.

## Signing in

1. In Rollbar, open the project's **Settings → Project Access Tokens** and copy a token with the **read** scope. It is sent as the `X-Rollbar-Access-Token` header.
2. Optionally paste an **account access token** with **read** scope (**Account Settings → Account Access Tokens**) to add the account's projects, teams, users and team memberships.

**Test source** lists the project's environments (`GET /environments`), which checks the project access token. Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Project access token | required | A project access token with the read scope (the project's Settings → Project Access Tokens). It reads the project's items, occurrences, deploys and environments. Sent as the X-Rollbar-Access-Token header. |
| Account access token (optional) | none | An account access token with the read scope (Account Settings → Account Access Tokens), to also read the account's projects, teams, users and which projects and users each team has. Empty to read the project only. |
| Start date | none | Read occurrences from this day (YYYY-MM-DD) on the first sync. Empty for every occurrence Rollbar still keeps. The other streams are always read whole. |
| Environment | none | Only read items of this environment (production, staging ...). Empty for all environments. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `items` | `GET /items` | `id` | Full refresh |
| `occurrences` | `GET /instances` | `id` | Incremental on `id` |
| `deploys` | `GET /deploys` | `id` | Full refresh |
| `environments` | `GET /environments` | `id` | Full refresh |
| `projects` | `GET /projects` | `id` | Full refresh |
| `teams` | `GET /teams` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |
| `team_projects` | `GET /team/{id}/projects` | `team_id`, `project_id` | Full refresh |
| `team_users` | `GET /team/{id}/users` | `team_id`, `user_id` | Full refresh |

- Items are read whole on each sync; occurrences (`/instances`) come newest first, paged by `last_id`, so an incremental sync stops once it reaches the highest occurrence ID it saved.
- The account streams (projects, teams, users, team projects, team users) are read only when an account access token is set; they send that token instead of the project's.
- Rollbar answers `{ err, result }`; a non-zero `err` with a `message` is reported as the error.
- Left out for now: RQL queries, metrics, notification rules and item occurrence counts over time.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,642 rows over 9 streams), new and changed data, and an incremental sync (446 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Rollbar's own API reference, in the shape it documents; it was not captured from a real project.
- **Not tested against a real Rollbar project yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
