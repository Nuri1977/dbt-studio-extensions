# Inlet source: Okta

An **Okta** source for [Rosetta Inlet](../core): reads users, groups, group members, group rules, applications, application group assignments, user types and the System Log of an Okta org through the **Okta Management API** (`https://<your org>.okta.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written from Okta's API reference, in the shape it documents. This source has **not been run against a real Okta org yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-okta-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Okta**, and fill in the form.

## Signing in

An Okta **API token**, sent as `Authorization: SSWS <token>`, as Okta's Management API asks. A token can do what the admin who made it can do, so make it as an admin with only read rights:

1. In the Okta Admin Console, give the admin who will make the token (a service account is best) the **Read-only Administrator** role (**Security → Administrators → Add administrator**).
2. Signed in as that admin, open **Security → API → Tokens**, click **Create token**, give it a name (for example `Rosetta Inlet`) and, if your org asks, the networks it may be used from.
3. Copy the token at once: Okta shows it only once.
4. In the form, type your **Okta domain** (`acme.okta.com`, `acme.oktapreview.com`, `acme.okta-emea.com` or your custom domain; the admin console address, `acme-admin.okta.com`, works too) and paste the token.

Okta expires a token that has not been used for 30 days, and revokes it when its admin is deactivated. The token is kept in Studio's keystore. Signing in as an OAuth 2.0 service app (with `okta.*.read` scopes) is not offered yet.

## Settings

| Field | Default | Notes |
|---|---|---|
| Okta domain | required | Your org's domain, as in its address; the admin console address works too. |
| API token | required | Made by a read-only admin. Kept in Studio's keystore. |
| Start date | none | Read users changed after this day (YYYY-MM-DD), and System Log events from this day. Empty for all users and the last 89 days of the System Log. Groups are always read whole on the first sync. |
| Minutes to read again | `10` | Each incremental sync also reads users, groups and System Log events changed this many minutes before the saved cursor, since Okta's search index and System Log can lag a little behind. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `users` | `GET /users?search=lastUpdated gt "…"` | `id` | Incremental on `last_updated` |
| `groups` | `GET /groups?search=lastUpdated gt "…" or lastMembershipUpdated gt "…"` | `id` | Incremental on `last_changed` |
| `group_members` | `GET /groups/{id}/users` | `group_id`, `user_id` | Full refresh |
| `group_rules` | `GET /groups/rules` | `id` | Full refresh |
| `applications` | `GET /apps` | `id` | Full refresh |
| `application_group_assignments` | `GET /apps/{id}/groups` | `app_id`, `group_id` | Full refresh |
| `user_types` | `GET /meta/types/user` | `id` | Full refresh |
| `logs` | `GET /logs` (System Log) | `uuid` | Incremental on `published` |

- Lists are read 200 to a page (`limit=200`; the System Log 1,000, its most), following the `rel="next"` link of each answer's `Link` header.
- **Users** are always asked for with Okta's `search` (`lastUpdated gt "<cursor less Minutes to read again>"`, or the start date, or 1970 for all), oldest change first (`sortBy=lastUpdated&sortOrder=asc`): without a search or filter Okta leaves out `DEPROVISIONED` users. Profile fields become columns (login, email, names, title, department, employee number, manager ...), and the whole profile, custom attributes included, is kept in `profile` (JSON). Passwords and recovery questions are never in Okta's answers; only the credential provider is kept.
- **Groups** are asked for when their profile or their members changed (`lastUpdated` or `lastMembershipUpdated`); `last_changed` is the later of the two. Groups ignore the start date, so that **group members** (read whole, for every group, each sync) cover every group.
- **Group members** and **application group assignments** are read for each group or application in turn. A large org has many groups: each takes at least one request per sync.
- **System Log** events are asked for with `since` (the saved cursor less **Minutes to read again**, or the start date) and `until` (the time the sync started), oldest first (`sortOrder=ASCENDING`). With `until` the request is bounded, so its pages end; without it Okta would keep a next link forever. Okta keeps the System Log for 90 days, so `since` is never set more than 89 days back: a first sync reads at most the last 89 days.
- Applications leave out their `credentials` and `settings` (sign-in configuration); accessibility, visibility and features are JSON.
- Times are timestamps with a time zone.
- Rate limits (HTTP 429, with Okta's `X-Rate-Limit-*` headers) are waited out and retried; Okta sets its limits per endpoint and per minute.
- Left out for now: application users (one row per user per app; large), user factors and roles, admin role assignments, devices, policies, authorization servers, identity providers, network zones, event hooks, and group membership history (the System Log has `group.user_membership.*` events).

## Tests

- `npm test`: the config has no problems, the domain (also the admin console address), SSWS sign-in, error texts with causes, the users and groups `search`, the System Log's `since` floor and `until`, row mapping, **Test source** (signed in, a refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 450 users (30 deprovisioned), 30 groups with 921 memberships, 4 group rules, 12 applications with 18 group assignments, 2 user types and 4,800 System Log events, with Link-header paging, a 90-day System Log and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (5,658 rows over 8 streams), new, changed and deprovisioned users, a new group and changed memberships, new events, and an incremental sync (14 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Okta's own API reference (Management API v1), in the shape it documents; it was not captured from a real org.
- **Not tested against a real Okta org yet**, and not yet run in the desktop app. A run with a real org may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
