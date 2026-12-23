# Inlet source: Datadog

A **Datadog** source for [Rosetta Inlet](../core): reads monitors, dashboards, synthetic tests, SLOs, downtimes, incidents, users, roles, teams, hosts, events and, if you choose, Audit Trail events of a Datadog organization through the **Datadog API** (v1 and v2, `https://api.<your site>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Datadog's API reference, in the shape it documents. This source has **not been run against a real Datadog organization yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-datadog-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Datadog**, and fill in the form.

## Signing in

Datadog's API takes two keys on every request: an **API key** (the `DD-API-KEY` header), which says which organization it is, and an **application key** (the `DD-APPLICATION-KEY` header), which reads with the rights of the user or service account that owns it.

1. Pick your **Datadog site**: the one in the address you sign in at. `app.datadoghq.com` is `datadoghq.com` (US1); `us3.datadoghq.com`, `us5.datadoghq.com`, `ap1.datadoghq.com` and `ap2.datadoghq.com` are themselves; `app.datadoghq.eu` is `datadoghq.eu` (EU1); `app.ddog-gov.com` is `ddog-gov.com` (US1-FED). Keys work only on their own site.
2. **API key**: **Organization Settings → API Keys → New Key** (or copy an existing one).
3. **Application key**: best one of a **service account** with the **Datadog Read Only Role** (**Organization Settings → Service Accounts → New Service Account**, then **Application Keys → New Key** on it). A personal key (**Personal Settings → Application Keys**) works too, and reads what you can read. If you limit the key's scopes, give it the read scopes of the streams you sync: `monitors_read`, `dashboards_read`, `synthetics_read`, `slos_read`, `monitors_downtime`, `incident_read`, `user_access_read`, `teams_read`, `hosts_read`, `events_read`, and `audit_logs_read` for Audit Trail events (the Read Only role does not have that one; the Admin role does).
4. Copy the application key at once: Datadog shows it only once.

**Test source** asks for the current user (`GET /api/v2/current_user`), which checks both keys. Both keys are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Datadog site | `datadoghq.com` | US1, US3, US5, EU1, AP1, AP2 or US1-FED. |
| API key | required | Kept in Studio's keystore. |
| Application key | required | Best a read-only service account's. Kept in Studio's keystore. |
| Start date | none | Read events (and Audit Trail events) from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Event search query | none | Only read events that match this event search query (`source:alert`, `service:web` ...). Empty for all. |
| Minutes to read again | `15` | Each incremental sync also reads events from this many minutes before the saved cursor, since events can arrive late. |
| Read Audit Trail events | off | Adds the `audit_logs` stream. Needs `audit_logs_read`. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `monitors` | `GET /api/v1/monitor` | `id` | Full refresh |
| `dashboards` | `GET /api/v1/dashboard` (the list, without widgets) | `id` | Full refresh |
| `synthetic_tests` | `GET /api/v1/synthetics/tests` | `public_id` | Full refresh |
| `slos` | `GET /api/v1/slo` | `id` | Full refresh |
| `downtimes` | `GET /api/v2/downtime` | `id` | Full refresh |
| `incidents` | `GET /api/v2/incidents` | `id` | Full refresh |
| `users` | `GET /api/v2/users` | `id` | Full refresh |
| `roles` | `GET /api/v2/roles` | `id` | Full refresh |
| `teams` | `GET /api/v2/team` | `id` | Full refresh |
| `hosts` | `GET /api/v1/hosts` | `name` | Full refresh |
| `events` | `GET /api/v2/events` | `id` | Incremental on `timestamp` |
| `audit_logs` (if chosen) | `GET /api/v2/audit/events` | `id` | Incremental on `timestamp` |

- **Paging** as each endpoint documents it: monitors by `page` (from 0) and `page_size=100`; synthetic tests by `page_number` (from 0) and `page_size=100`; users, roles and teams by `page[number]` (from 0) and `page[size]=100` (their most); dashboards by `start` and `count=100`; SLOs by `offset` and `limit=100`; downtimes by `page[offset]` and `page[limit]=100`; incidents by `page[offset]` and `page[size]=100`; hosts by `start` and `count=1000` (their most), sorted by name so pages stay stable; events and Audit Trail events by the `page[cursor]` in each answer's `meta.page.after`, 1,000 a page.
- **Synthetic tests**: Datadog says it leaves tests the key may not see out of a page *after* paging, so a page can be short with more after it. This stream stops only on an empty page.
- **Events** are asked for oldest first (`sort=timestamp`) from the saved cursor less **Minutes to read again** (or the start date, or 30 days back) to the time the sync started, in milliseconds as Datadog documents (`filter[from]`, `filter[to]`). Datadog keeps events 15 months. Each event's own attributes are columns (title, status, priority, source, monitor ...), and all of them are kept in `attributes` (JSON).
- **Audit Trail events** are asked for the same way, with ISO times. Datadog keeps them 90 days (7 days without Audit Trail switched on), so `filter[from]` is never set more than 89 days back. Their columns (`evt_name`, `action`, `asset_*`, `usr_*`, `network_client_ip`) come from the attributes Datadog's Audit Trail docs list; every attribute is kept in `attributes` (JSON).
- **Hosts** are those that reported in the 7 days before the sync (`from`); Datadog keeps hosts 7 days. An Amazon EC2 host has `aws_id` instead of `id`, so hosts are keyed by `name`.
- Monitor options, SLO queries and thresholds, synthetic test config and options, downtime schedules and incident fields are JSON. JSON:API relationships become ID columns (`role_ids`, `permission_ids`, `created_by_id`, `commander_user_id` ...).
- Times are timestamps with a time zone (SLO times come as seconds, hosts' as seconds; both are read).
- Rate limits (HTTP 429, with Datadog's `X-RateLimit-*` headers) are retried with a growing wait. Datadog sets its limits per endpoint.
- Left out for now: logs, metrics and traces (query APIs, not lists), dashboard widgets and notebooks, monitor groups and history, SLO history, synthetic test results, incident todos and attachments, team memberships, security signals, usage and cost.

## Tests

- `npm test`: the config has no problems, the site, both key headers, error texts in both of Datadog's error shapes, the Audit Trail choice, the events and Audit Trail time filters (milliseconds and ISO, the 89-day floor), paging per endpoint, row mapping, **Test source** (signed in, refused keys, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 230 monitors, 140 dashboards, 230 synthetic tests (2 the key may not see), 120 SLOs, 35 downtimes, 25 incidents, 260 users, 3 roles, 12 teams, 1,500 hosts (20 stale), 1,440 events and 2,400 Audit Trail events over 100 days, with one 429) through the Inlet core into a DuckDB warehouse: check, refused keys, discover, a first sync (6,109 rows over 12 streams), new and changed data, and an incremental sync (7 events and 5 Audit Trail events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Datadog's own API reference and the OpenAPI definitions Datadog publishes with its API clients, in the shape they document; it was not captured from a real organization.
- **Not tested against a real Datadog organization yet**, and not yet run in the desktop app. A run with a real organization may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
