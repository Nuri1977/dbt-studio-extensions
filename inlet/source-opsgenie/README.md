# Inlet source: Opsgenie

An **Opsgenie** source for [Rosetta Inlet](../core): reads alerts, incidents, users, teams and their members, schedules and their rotations, escalations, services, integrations and heartbeats of an Opsgenie account through the **Opsgenie REST API** (`https://api.opsgenie.com`, or `https://api.eu.opsgenie.com` in the EU region).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Opsgenie's API reference, in the shape it documents. This source has **not been run against a real Opsgenie account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-opsgenie-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Opsgenie**, and fill in the form.

## Signing in

Opsgenie's REST API takes the key of an **API integration** in the `Authorization: GenieKey <key>` header.

1. Pick your **region**: `us` if you sign in at `app.opsgenie.com`, `eu` if at `app.eu.opsgenie.com`. A key works only in its own region.
2. In Opsgenie, **Settings → Integrations → Add integration → API** (or, for one team's data, **Teams → the team → Integrations**). Name it, for example *Rosetta Inlet*.
3. Give it **Read Access**, and **Configuration Access** for the users, teams, schedules, escalations, integrations and heartbeats lists. Leave **Create and Update Access** and **Delete Access** off; this source never writes. Do not restrict it to access configurations, or the account check is refused.
4. Switch the integration on, save it, and copy its **API key**.

A key of a team's integration reads only what that team may see (Opsgenie lists only that team's services and integrations, for example).

**Test source** asks for the account (`GET /v2/account`) and shows its name and plan. The key is kept in Studio's keystore; a key pasted with the `GenieKey` word in front still works.

## Settings

| Field | Default | Notes |
|---|---|---|
| Region | `us` | `us` (api.opsgenie.com) or `eu` (api.eu.opsgenie.com). |
| API key | required | An API integration's key. Kept in Studio's keystore. |
| Start date | none | Read alerts and incidents changed on or after this day (YYYY-MM-DD). Empty for every alert the API can list (see the 20,000 note below). The other streams are always read whole. |
| Alert search query | none | Only read alerts that match this Opsgenie alert search query (`teams:ops`, `priority:P1` ...). Empty for all. |
| Minutes to read again | `5` | Each incremental sync also reads alerts and incidents changed this many minutes before the saved cursor. |
| Read incidents and services | on | The `incidents` and `services` streams. Opsgenie's Incident and Service APIs need a Standard or Enterprise plan; switch this off on other plans. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `alerts` | `GET /v2/alerts` | `id` | Incremental on `updated_at` |
| `incidents` (if chosen) | `GET /v1/incidents` | `id` | Incremental on `updated_at` |
| `users` | `GET /v2/users` | `id` | Full refresh |
| `teams` | `GET /v2/teams` | `id` | Full refresh |
| `team_members` | `GET /v2/teams/{id}` (each team) | `team_id`, `user_id` | Full refresh |
| `schedules` | `GET /v2/schedules?expand=rotation` | `id` | Full refresh |
| `schedule_rotations` | `GET /v2/schedules?expand=rotation` (each schedule's rotations) | `id` | Full refresh |
| `escalations` | `GET /v2/escalations` | `id` | Full refresh |
| `services` (if chosen) | `GET /v1/services` | `id` | Full refresh |
| `integrations` | `GET /v2/integrations` | `id` | Full refresh |
| `heartbeats` | `GET /v2/heartbeats` | `name` | Full refresh |

- **Alerts and incidents** are asked for newest change first (`sort=updatedAt&order=desc`), 100 a page by `offset` and `limit` (the most Opsgenie allows). Opsgenie's search query cannot filter on the update time, so the read keeps the records changed since where it starts (the saved cursor less **Minutes to read again**, or the start date) and stops at the first page that reaches older ones. A record changed while the read pages moves to the front, so a page can repeat one; repeats in one read are dropped.
- **At most 20,000 alerts for one search.** Opsgenie refuses a page whose `offset` plus `limit` reaches 20,000 ("Sum of offset and limit should be lower than 20K"). If more than about 20,000 alerts changed since the start date (or, with no start date, ever), the first sync stops with that message: set a later start date, or narrow it with an alert search query. Incremental syncs read only what changed since the last one.
- **Users** and **services** are paged by `offset` and `limit=100` in a stable order (by username, by name). Teams, schedules, escalations, integrations and heartbeats come whole, as Opsgenie documents them, without paging.
- **Team members** come from each team's own record (`GET /v2/teams/{id}`), one request a team; a member with no role is a `user`, as Opsgenie documents.
- **Schedule rotations** are each schedule's `rotations` (asked for with `expand=rotation`), with `schedule_id` and `schedule_name`; their participants and time restriction are JSON.
- Alert responders, tags and report times (`ack_time`, `close_time`, milliseconds), incident responders and impacted services, user addresses, escalation rules and repeats are columns or JSON as Opsgenie returns them. Field names become snake_case columns (`tinyId` → `tiny_id`).
- Times are timestamps with a time zone.
- Rate limits (HTTP 429, with Opsgenie's `X-RateLimit-*` headers) are retried with a growing wait. Opsgenie sets its limits per domain (alerts, incidents, configuration ...).
- Left out for now: alert notes, logs, recipients and attachments, incident timelines, on-call participants and schedule timelines, escalation and notification rules of users, contacts, saved searches, maintenance windows and policies.

## Tests

- `npm test`: the config has no problems, the region, the GenieKey header (trimmed, a pasted `GenieKey` word dropped), error texts, the incidents choice, the alerts read (newest change first, kept from where it starts, the search query), paging per endpoint, row mapping, **Test source** (signed in, refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,250 alerts, 140 incidents, 230 users, 9 teams with 63 members, 6 schedules with 12 rotations, 7 escalations, 130 services, 15 integrations and 11 heartbeats, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,193 rows over 11 streams; alerts and incidents from the start date), new and changed data, and an incremental sync (8 alerts and 2 incidents; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Opsgenie's own API reference (docs.opsgenie.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Opsgenie account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
