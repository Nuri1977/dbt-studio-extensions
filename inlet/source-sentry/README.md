# Inlet source: Sentry

A **Sentry** source for [Rosetta Inlet](../core): reads issues, error events, projects, releases, teams, members and repositories of a Sentry organization through Sentry's web API v0 (`https://sentry.io/api/0`, your region's `https://us.sentry.io/api/0` or `https://de.sentry.io/api/0`, or a self-hosted Sentry's `/api/0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Sentry's API reference, in the shape it documents. This source has **not been run against a real Sentry organization yet**, on sentry.io or self-hosted.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sentry-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Sentry**, and fill in the form.

## Signing in

An auth token, sent as `Authorization: Bearer …`. Either kind below works; an **organization token** (the kind Sentry makes for CI, with only the `org:ci` scope) cannot read issues or members.

**A personal token** (reads what its user may see):

1. Sign in to Sentry and open **User settings → Personal Tokens** (on sentry.io: `sentry.io/settings/account/api/auth-tokens/`).
2. **Create New Token**, and give it read access: `org:read`, `project:read`, `event:read`, `member:read` and `project:releases`.
3. Copy the token (Sentry shows it once) into the form.

**An internal integration's token** (belongs to the organization, not to a person, so it keeps working when someone leaves):

1. As an owner or manager, open **Settings → Developer Settings → Custom Integrations → Create New Integration → Internal Integration**.
2. Give it **Read** on Project, Issue & Event, Organization, Member and Release, and save.
3. Copy the token it shows into the form.

Then type the organization's slug (`acme` for `acme.sentry.io`; the address works too). Organizations stored in the EU or the US can use their region's address (`https://de.sentry.io`, `https://us.sentry.io`); a self-hosted Sentry uses its own address. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization | required | The organization's slug, as in `acme.sentry.io` or `sentry.io/organizations/acme/`. The address works too. |
| Auth token | required | A personal or internal integration token with the read scopes above. Kept in Studio's keystore. |
| Sentry address | `https://sentry.io` | `https://us.sentry.io` or `https://de.sentry.io` for your organization's region, or a self-hosted Sentry's address. `/api/0` is added. |
| Start date | none | Read issues last seen, and events received, on or after this day (YYYY-MM-DD). |
| Days to read | `90` | Without a start date, the first sync reads issues and events of this many days back. Sentry keeps events 30 to 90 days, depending on the plan. |
| Issue search | empty | A Sentry search to filter issues (`is:unresolved`, `level:error`, ...). Empty reads all issues, resolved and ignored too (Sentry's own default is `is:unresolved`). |
| Minutes to read again | `60` | Each incremental sync also reads issues and events this many minutes before the saved cursor, for events that reach Sentry late. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `projects` | `GET /organizations/{org}/projects/` | `id` | Full refresh |
| `teams` | `GET /organizations/{org}/teams/` | `id` | Full refresh |
| `members` | `GET /organizations/{org}/members/` | `id` | Full refresh |
| `repositories` | `GET /organizations/{org}/repos/` | `id` | Full refresh |
| `releases` | `GET /organizations/{org}/releases/` | `id` | Full refresh |
| `issues` | `GET /organizations/{org}/issues/` | `id` | Incremental on `last_seen` |
| `events` | `GET /projects/{org}/{project}/events/`, each project | `project_id`, `id` | Incremental on `date_created` |

- Lists are read 100 to a page (`per_page=100`, `limit=100` for issues), following the `rel="next"` link of Sentry's `Link` header until its `results` says `"false"`.
- **Issues** are asked for in a time window, `start` (the saved `last_seen` less **Minutes to read again**, or the start date) to `end` (now), in ISO 8601 to the second, last seen first (`sort=date`), with **Issue search** as `query` and the hourly stats left out (`collapse=stats`). Sentry sends `count` as text; it is a number in the warehouse.
- **Events** are each project's error events (`GET /projects/{org}/{project}/events/`, without the full body), asked for in the same kind of window on `date_created`; the project's slug and id are kept on each row. Tags, the user and metadata are JSON.
- Sentry's camelCase fields become snake_case columns (`dateCreated` → `date_created`, `shortId` → `short_id`); nested teams, assignees and providers come as ids and names beside the record. Times are timestamps with a time zone.
- Projects, teams, members, repositories and releases have no filter on a changed time in the API, so they are read in full each sync.
- Rate limits (HTTP 429) are waited out and retried.

## Limits

- An issue's `last_seen` moves only when a new event arrives; an issue resolved, ignored or assigned with no new event is not read again by an incremental sync. A full refresh of `issues` (over the start date or Days to read) picks those changes up.
- Events can be many: each project's events of the window are read 100 to a page. Use a recent start date, or leave `events` out of the connection, for busy projects. Only events Sentry still keeps (30 to 90 days) can be read.
- Members and repositories pages: the API reference does not list a page size for members; Sentry's default (100) is used.
- Left out for now: transactions and spans, an issue's own events, tags, comments and activity, alert rules, monitors (crons), replays, environments, deploys, commits, user feedback and the stats endpoints. Organization tokens (`org:ci` only) are not enough.

## Tests

- `npm test`: the config has no problems, organization and address forms, where issues and events start, sign-in, the Link header stop, issue and event windows, row mapping, **Test source** (signed in, refused token, unknown organization, region address, settings problems), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/sentryApi.js`: 6 projects, 4 teams, 130 members (5 pending invites), 5 repositories, 230 releases, 480 issues (30 last seen before the start date), 1,300 events (40 before it), and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (2,085 rows over 7 streams), a new project, member, repository, releases, issues and events, issues seen again and resolved, and an incremental sync (415 rows: the five full refresh streams again in full, 11 issues and 24 events). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Sentry's own API reference (web API v0), in the shape it documents; it was not captured from a real organization. The 429 body and headers are a guess; the reference does not show them.
- **Not tested against a real Sentry organization yet**, and not yet run in the desktop app. A run with a real organization may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
