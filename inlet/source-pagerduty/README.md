# Inlet source: PagerDuty

A **PagerDuty** source for [Rosetta Inlet](../core): reads incidents, log entries, services, users, teams, escalation policies, schedules, the current on-calls and priorities of a PagerDuty account through PagerDuty's **REST API v2** (`https://api.pagerduty.com`, or `https://api.eu.pagerduty.com` for the EU service region), with the versioned `Accept: application/vnd.pagerduty+json;version=2` header.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from PagerDuty's API reference, in the shape it documents. This source has **not been run against a real PagerDuty account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pagerduty-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PagerDuty**, and fill in the form.

## Signing in

A REST API key, sent as `Authorization: Token token=<key>`, as PagerDuty's API asks.

1. Sign in to PagerDuty as an Admin or the Account Owner (only they can make general access keys).
2. Open **Integrations → Developer Tools → API Access Keys**.
3. **Create New API Key**, give it a description (for example `Rosetta Inlet`), and tick **Read-only API Key**: the source only reads.
4. **Create Key**, and copy the key at once: PagerDuty shows it only once.
5. Paste it into the form, and pick the service region: `eu` if your PagerDuty address is `yourname.eu.pagerduty.com`, else `us`.

A user token key (**My Profile → User Settings → Create API User Token**, on accounts with Advanced Permissions) works too, but reads only what that user may see. An **Events** integration key (the routing key of a service) is a different thing and is refused. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| REST API key | required | A general access REST API key; read-only is enough. Kept in Studio's keystore. |
| Service region | `us` | `us` for `yourname.pagerduty.com`, `eu` for `yourname.eu.pagerduty.com`. A key only works in its own region. |
| Start date | 365 days back | Read incidents and log entries created on or after this day (YYYY-MM-DD). |
| Days per request window | `30` | Incidents and log entries are asked for in windows of this many days (at most 180; PagerDuty allows a range of 6 months). PagerDuty pages at most 10,000 records per question, so an account with more than 10,000 incidents or log entries in one window needs shorter windows. |
| Days to read again | `3` | Each incremental sync also reads incidents and log entries created this many days before the saved cursor, so an incident acknowledged or resolved since the last sync arrives with its new status. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `incidents` | `GET /incidents` | `id` | Incremental on `created_at` |
| `log_entries` | `GET /log_entries` | `id` | Incremental on `created_at` |
| `services` | `GET /services` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |
| `teams` | `GET /teams` | `id` | Full refresh |
| `escalation_policies` | `GET /escalation_policies` | `id` | Full refresh |
| `schedules` | `GET /schedules` | `id` | Full refresh |
| `oncalls` | `GET /oncalls` | none | Full refresh (a snapshot of who is on call now) |
| `priorities` | `GET /priorities` | `id` | Full refresh |

- Every list is read 100 to a page (`limit=100`, `offset`), until PagerDuty answers `more: false`.
- **Incidents** and **log entries** are asked for by creation time (`since` and `until`, in windows of **Days per request window**, times in UTC), incidents oldest first (`sort_by=created_at:asc`). PagerDuty has no filter on the time an incident last changed, so a later change (acknowledged, resolved) shows up in two ways: the incident is read again while it is within **Days to read again** of the saved cursor, and every change is a row in **log entries** (`acknowledge_log_entry`, `resolve_log_entry` and so on), which is the full history. Rows read twice keep one copy by key.
- References to other records (the service, escalation policy, priority of an incident; the incident, agent and user of a log entry) become `_id` and `_name` columns; lists such as assignments, acknowledgements, teams, escalation rules, support hours and contact method references are JSON.
- **On-calls** have no id of their own (a user, a schedule or none for a direct target, an escalation policy, a level, a start and an end), so the stream is a snapshot without a key, read whole each time.
- Rate limits (HTTP 429) are waited out and retried.
- Left out for now: alerts and notes of each incident (one request per incident), analytics, audit records, business services, schedule layers and overrides, maintenance windows, incident workflows, status pages and tags.

## Tests

- `npm test`: the config has no problems, the region, the key and its header, error texts, windows and incremental settings, row mapping, **Test source** (a refused key in the EU region, an empty key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 520 incidents (20 before the start date and a burst of 120 in one hour, more than one page in one window), 1,557 log entries, 12 services, 130 users, 6 teams, 8 escalation policies, 5 schedules, 16 on-calls and 5 priorities, one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,179 rows over 9 streams), new and changed incidents, a new user and a renamed team, and an incremental sync (9 incidents and 22 log entries; the other streams read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from PagerDuty's own API reference (REST API v2), in the shape it documents; it was not captured from a real account.
- **Not tested against a real PagerDuty account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
