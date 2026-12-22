# Inlet source: Zendesk Support

A **Zendesk Support** source for [Rosetta Inlet](../core): reads tickets, ticket comments, users, organizations, groups, ticket fields and satisfaction ratings into any Inlet destination.

It talks to the Zendesk REST API (`https://<subdomain>.zendesk.com/api/v2`) with Node's own `fetch`, so it bundles no Zendesk library.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. The token is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zendesk-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zendesk Support**.

## Signing in

The incremental exports need an **admin**.

- **API token**: an admin's email and an API token (Admin Center → Apps and integrations → APIs → API tokens).
- **OAuth access token**: a token of an OAuth client with the `read` scope.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | | `rosetta` for `rosetta.zendesk.com` (the whole address works too). |
| Sign in with | API token | As above. |
| Start date | a year ago | Records changed on or after this day on the first sync. |

## Streams

| Stream | Read with | Cursor | Notes |
|---|---|---|---|
| tickets | incremental ticket export (cursor paging) | updated_at | Deleted tickets come with status `deleted`; custom fields, tags and via as JSON. |
| ticket_comments | incremental ticket event export with comment events | created_at | One row per comment: body, plain and HTML body, public or internal, author, attachments. |
| users | incremental user export (cursor paging) | updated_at | Agents and end users, with user fields as JSON. |
| organizations | incremental organization export | updated_at | With organization fields as JSON. |
| groups | list | full refresh | |
| ticket_fields | list | full refresh | To name the ids in `tickets.custom_fields`. |
| satisfaction_ratings | list from a start time | updated_at | |

Every stream has `id` as its key. An incremental read starts at the second of the saved time (the exports answer records changed at or after it), so the newest record of the last sync is read again and kept once by `id`. The time-based exports start each page at the second the last one ended, so records of that second come twice in one read; the second copy is skipped.

## Limits

- Zendesk allows 10 incremental export requests a minute (30 with the High Volume add-on); its 429 answers are waited out, so a big first sync takes a while.
- A start time must be at least a minute old; the export is never asked for anything newer.
- Ticket comments are read through ticket events, so a comment that is redacted later keeps its first text until a full refresh.
- Ticket metrics, macros, views, triggers, SLA policies, Help Center articles and chat are not read in this version.

## Tests

- `npm test`: the config has no problems, the subdomain, row shapes, the spec, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/zendeskApi.js`: users/me, the cursor-based ticket and user exports, the time-based organization and ticket event exports, groups, ticket fields and ratings with cursor paging, in the documented shape, with one 429 and Retry-After) through the Inlet core into a DuckDB warehouse: sign-in, a refused token, discover, a first sync (2,584 records), then 8 new tickets, 5 answered, 3 new users, an organization renamed and 4 new ratings, and an incremental sync (75 records). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Zendesk account yet.** The recorded data follows Zendesk's documentation; a real account may show fields or behaviour it does not.
