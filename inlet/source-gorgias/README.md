# Inlet source: Gorgias

A **Gorgias** source for [Rosetta Inlet](../core): reads tickets, messages, customers, satisfaction surveys, events, users, teams, tags, views and integrations of a Gorgias help desk through the Gorgias REST API (`https://<domain>.gorgias.com/api`), with cursor paging as Gorgias documents it in December 2026 (the offset paging it used before is deprecated).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one small hook, [hooks.js](hooks.js): Gorgias writes its times in UTC without a zone (`2019-07-05T14:42:00.384938`), and the hook adds the zone so they are not read as local time. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gorgias-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Gorgias**, and fill in the form.

## Signing in

Basic auth with the username and API key from **Settings → REST API** in Gorgias: the username is the email address of the user who made the key. The key acts with that user's permissions, so use an admin's key to read every ticket. The key is kept in Studio's keystore. (Gorgias's OAuth sign-in is for public apps and is not used here.)

## Settings

| Field | Default | Notes |
|---|---|---|
| Domain | required | The first part of your Gorgias address: rosetta for rosetta.gorgias.com. A full link works too. |
| Username (email) | required | The username shown under Settings → REST API. |
| API key | required | Settings → REST API → Create API key. Kept in Studio's keystore. |
| Start date | none | Tickets and customers changed, and messages and events created, on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `tickets` | `GET /api/tickets` | `id` | `updated_datetime` |
| `messages` | `GET /api/messages` | `id` | `created_datetime` |
| `customers` | `GET /api/customers` | `id` | `updated_datetime` |
| `satisfaction_surveys` | `GET /api/satisfaction-surveys` | `id` | full refresh |
| `events` | `GET /api/events` | `id` | `created_datetime` |
| `users` | `GET /api/users` | `id` | full refresh |
| `teams` | `GET /api/teams` | `id` | full refresh |
| `tags` | `GET /api/tags` | `id` | full refresh |
| `views` | `GET /api/views` | `id` | full refresh |
| `integrations` | `GET /api/integrations` | `id` | full refresh |

- Gorgias's ticket, message and customer lists have no "changed since" filter, only an order. So these streams read newest first (`order_by=updated_datetime:desc`, or `created_datetime:desc` for messages), keep the records at or after where the read starts, and stop at the first page that reaches it. An incremental sync reads only the pages with changes; the first sync (or one with no start date) reads every page.
- Events are read with `created_datetime[gte]`, oldest first.
- Satisfaction surveys are read in full each time: a survey is scored days after it is made, and the list can only be ordered by creation time.
- Messages are read from the account-wide messages list, not ticket by ticket, so new messages cost a few requests, not one per ticket.
- Ticket `tags` are the tag names, `customer_id`, `assignee_user_id` and `assignee_team_id` the ids of the nested objects; `custom_fields`, `meta` and message `source` are kept as JSON. Team members and the teams and users a view is shared with are lists of ids.
- Integrations are read without their `http` settings and `meta`, which can hold the address and headers of a private HTTP integration.
- Rate limits (HTTP 429, 40 requests per 20 seconds for an API key) are waited out with Gorgias's Retry-After and retried.
- Left out for now: ticket and customer custom field definitions, macros, rules, widgets, jobs, voice calls and their recordings, and per-view ticket lists.

## Tests

- `npm test`: the config has no problems, the domain, the UTC times, row mapping, the stop at the start, sign-in, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 640 tickets, 1,920 messages, 280 customers, 150 surveys, 900 events, 14 users, 4 teams, 25 tags, 9 views and 6 integrations, served with Gorgias's cursor pages and order_by, times without a zone, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,948 rows over 10 streams), new and changed data, and an incremental sync (261 rows: 9 tickets, 14 messages, 5 customers and 21 events, each with the newest record of the last sync again, and the full-refresh streams again; one page of tickets). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Gorgias's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Gorgias account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
