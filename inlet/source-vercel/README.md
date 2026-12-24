# Inlet source: Vercel

A **Vercel** source for [Rosetta Inlet](../core): reads the signed-in user, teams, projects, deployments, project environment variable names (never their values), domains, aliases, webhooks and, for a team, its members from Vercel through the **Vercel REST API (`https://api.vercel.com`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Vercel's API reference, in the shape it documents. This source has **not been run against a real Vercel account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-vercel-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Vercel**, and fill in the form.

## Signing in

1. In Vercel, **Account Settings → Tokens → Create**, scoped to your personal account or to the team you want to read, with an expiry you are comfortable with.
2. Paste it in **Access token**. It is sent as `Authorization: Bearer <token>`.
3. For a team, type its **Team ID** (`team_...`, from the team's **Settings → General**) or its slug; it is sent as `teamId` (or `slug`) on team resources.

**Test source** reads the signed-in user (`GET /v2/user`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | A Vercel access token (Account Settings → Tokens → Create), scoped to your personal account or to the team you read. Sent as a Bearer token. |
| Team ID | none | Read a team's projects and deployments: the team ID (team_...) from the team's Settings → General, or its slug. Empty for your personal account. |
| Start date | none | Read deployments made from this day (YYYY-MM-DD). Empty for the last 90 days. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `user` | `GET /v2/user` | `id` | Full refresh |
| `teams` | `GET /v2/teams` | `id` | Full refresh |
| `projects` | `GET /v10/projects` | `id` | Full refresh |
| `deployments` | `GET /v7/deployments` | `uid` | Incremental on `created` |
| `project_env_vars` | `GET /v10/projects/{id}/env` | `project_id`, `id` | Full refresh |
| `domains` | `GET /v5/domains` | `id` | Full refresh |
| `aliases` | `GET /v4/aliases` | `uid` | Full refresh |
| `team_members` (if chosen) | `GET /v3/teams/…/members` | `uid` | Full refresh |
| `webhooks` | `GET /v1/webhooks` | `id` | Full refresh |

- Lists are newest first, 100 a page, paged back with `until` set to the answer's `pagination.next`.
- Deployments are asked for with `since` (milliseconds), from the saved cursor less an hour (or the start date, or 90 days back).
- Environment variables are read for each project: key, type, targets, branch and who changed them. Their values are never read into the warehouse.
- Team members are read only when a team ID (`team_...`) is set.
- Left out for now: deployment events and build logs, project domains and redirects, checks, edge config, log drains, usage and billing.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (768 rows over 9 streams), new and changed data, and an incremental sync (297 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Vercel's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Vercel account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
