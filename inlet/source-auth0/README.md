# Inlet source: Auth0

An **Auth0** source for [Rosetta Inlet](../core): reads users, the tenant log, applications, connections, APIs, roles, organizations, organization members and actions of an Auth0 tenant through the **Auth0 Management API v2** (`https://<your tenant>.auth0.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with two read hooks in [hooks.js](hooks.js): one reads users past the 1,000-result limit of Auth0's user search, the other starts the tenant log's checkpoint (see the notes). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written from Auth0's Management API reference, in the shape it documents. This source has **not been run against a real Auth0 tenant yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-auth0-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Auth0**, and fill in the form.

## Signing in

A **Machine to Machine application** that gets a token for the Management API with the OAuth 2.0 client credentials grant (`POST https://<tenant>/oauth/token`, audience `https://<tenant>/api/v2/`). The token lasts a day by default and is renewed when it runs out.

1. In the Auth0 Dashboard, **Applications → Applications → Create Application**, pick **Machine to Machine Applications**, and give it a name (for example `Rosetta Inlet`).
2. Pick **Auth0 Management API** as the API to authorize, and tick only these read scopes: `read:users`, `read:logs`, `read:clients`, `read:connections`, `read:resource_servers`, `read:roles`, `read:organizations`, `read:organization_members`, `read:actions`. (Later: **Applications → APIs → Auth0 Management API → Machine to Machine Applications**.) Leave out `read:client_keys`, `read:connections_options` and `read:user_idp_tokens`: the source does not keep secrets.
3. In the application's **Settings** tab, copy the **Domain**, **Client ID** and **Client Secret** into the form.

Use the tenant's own Auth0 domain (`acme.us.auth0.com`, `acme.eu.auth0.com`, `acme.auth0.com` ...), not a custom domain: the Management API is reached only on the Auth0 domain. The client secret is kept in Studio's keystore. A stream whose scope is missing fails with Auth0's message (*Insufficient scope, expected any of: read:…*).

## Settings

| Field | Default | Notes |
|---|---|---|
| Tenant domain | required | The tenant's Auth0 domain, as in the application's Settings tab; a pasted address works too. |
| Client ID | required | Of a Machine to Machine application authorized for the Management API. |
| Client secret | required | Kept in Studio's keystore. |
| Start date | none | Read users changed on or after this day (YYYY-MM-DD), and log events from this day. Empty for all users and the oldest log events Auth0 still has. |
| Minutes to read again | `10` | Each incremental sync also reads users changed this many minutes before the saved cursor, since Auth0's user search can lag a little behind. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `users` | `GET /users?q=updated_at:[… TO *]&search_engine=v3&sort=updated_at:1` | `user_id` | Incremental on `updated_at` |
| `logs` | `GET /logs?from=<log_id>&take=100` | `log_id` | Incremental on `log_id` |
| `clients` | `GET /clients` (applications) | `client_id` | Full refresh |
| `connections` | `GET /connections` | `id` | Full refresh |
| `resource_servers` | `GET /resource-servers` (APIs) | `id` | Full refresh |
| `roles` | `GET /roles` | `id` | Full refresh |
| `organizations` | `GET /organizations` | `id` | Full refresh |
| `organization_members` | `GET /organizations/{id}/members` | `organization_id`, `user_id` | Full refresh |
| `actions` | `GET /actions/actions` | `id` | Full refresh |

- **Users** are read with Auth0's user search (`search_engine=v3`), `q=updated_at:[<cursor> TO *]` (the saved cursor less **Minutes to read again**, or the start date; times to the second in UTC, as Auth0 documents `YYYY-MM-DDTHH:mm:ss`), oldest change first, 100 to a page. Auth0's search pages through at most 1,000 results, so the hook reads at most 10 pages and then starts a new search at the last user's `updated_at`; users read twice are kept once. If more than 1,000 users were changed in one second (a bulk import, for example), the sync stops with an error rather than skip users: set a later start date, or use Auth0's user export job for that first load. Auth0 says its user search is eventually consistent and is not meant as a full export; for very large tenants the export job is the better first load.
- User columns: email, names, phone, picture, `blocked`, `logins_count`, last IP and login, password reset, the first identity's `connection` and `provider`, and `identities`, `multifactor`, `app_metadata` and `user_metadata` as JSON. Identity provider tokens (in `identities` only when the app has `read:user_idp_tokens`) are always taken out.
- **Logs** are read by checkpoint: `from=<the saved log ID>&take=100` gives the events after it in log ID order, with no limit on how many. The first sync finds the oldest event on or after the start date with a search (`q=date:[<day> TO *]&sort=date:1&per_page=1`) and goes on by checkpoint from it. Auth0 keeps log events for a few days to a month, depending on the plan, so sync at least that often. Columns: date, event `type` code, description, connection, client, IP, user, audience and scope, strategy, mobile, user agent, country and city, and `details`, `location_info` and `security_context` as JSON.
- **Clients**, **connections**, **organizations** and **organization members** page by checkpoint (`take=100`, then `from=<next>`). **Resource servers** and **roles** page with `page` (from 0) and `per_page=100`; **actions** with `per_page=50`.
- Left out on purpose: client secrets, signing and encryption keys, connection `options` (they can hold an identity provider's client secret), resource server signing secrets, and action `code`; action secrets are kept by name only (`secret_names`; Auth0 never sends their values).
- Organization members are read for each organization in turn, one request per 100 members.
- Times are timestamps with a time zone. Rate limits (HTTP 429, with Auth0's `X-RateLimit-*` headers) are waited out and retried.
- Left out for now: role members and permissions, user roles and permissions, grants, client grants, organization invitations and connections, log streams, hooks and rules (deprecated), custom domains, branding, prompts, tenant settings and stats, and user blocks and enrollments.

## Tests

- `npm test`: the config has no problems, the tenant domain, client credentials sign-in with the Management API audience, error texts, search times, user windows past the 1,000-result limit and the stop when 1,000 users share a second, the log checkpoint (first read by search, then by log ID), identity provider tokens taken out, row mapping (secrets left out), **Test source** (signed in, a refused secret, no grant for the Management API, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2,400 users (200 last changed in 2024, some social with provider tokens), 3,000 log events over 21 days, 7 applications, 4 connections, 3 APIs, 120 roles, 130 organizations with 410 members, 6 actions, with checkpoint and page paging, the search limit and one 429) through the Inlet core into a DuckDB warehouse: check, refused secret, discover, a first sync (5,880 rows over 9 streams), new and changed users, new log events, a new organization, members and role, and an incremental sync (11 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Auth0's own Management API v2 reference, in the shape it documents; it was not captured from a real tenant.
- **Not tested against a real Auth0 tenant yet**, and not yet run in the desktop app. A run with a real tenant may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
