# Inlet source: BugSnag

A **BugSnag** source for [Rosetta Inlet](../core): reads organizations, collaborators, projects, errors, events and releases of the BugSnag organizations a personal auth token can read through the **BugSnag Data Access API (`https://api.bugsnag.com`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from BugSnag's API reference, in the shape it documents. This source has **not been run against a real BugSnag account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bugsnag-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → BugSnag**, and fill in the form.

## Signing in

1. In the BugSnag dashboard, open your avatar → **Personal auth tokens → Generate new token**. It reads what you can read. A project's notifier API key does not work: it can only report errors.
2. Paste it in **Personal auth token**. It is sent as `Authorization: token <token>`, with `X-Version: 2` on every request.
3. Optionally list **project IDs** (comma separated) to read only those projects.

**Test source** reads the token's user (`GET /user`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal auth token | required | A personal auth token (BugSnag dashboard → your avatar → Personal auth tokens → Generate new token). It reads what you can read. Sent as Authorization: token <token>. Not a project API key: that one only reports errors. |
| Project IDs | none | Only read these projects (IDs, comma separated). Empty for every project of every organization the token can read. |
| Start date | none | Read errors seen and events received from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Read events | `true` | Also read the events stream: every occurrence of every error, which can be many rows. Errors already count their events. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `organizations` | `GET /user/organizations` | `id` | Full refresh |
| `collaborators` | `GET /organizations/{id}/collaborators` | `organization_id`, `id` | Full refresh |
| `projects` | `GET /organizations/{id}/projects` | `id` | Full refresh |
| `errors` | `GET /projects/{id}/errors` | `id` | Incremental on `last_seen` |
| `events` (if chosen) | `GET /projects/{id}/events` | `id` | Incremental on `received_at` |
| `releases` | `GET /projects/{id}/releases` | `id` | Full refresh |

- Lists are 100 a page, with the next page in the `Link` header.
- Collaborators and projects are read for each organization; errors, events and releases for each project.
- Errors are asked for by last seen, newest first; a sync stops paging once it reaches the saved cursor less an hour (or the start date, or 30 days back). An error whose status changes without being seen again is picked up on its next occurrence or on a full refresh.
- Events (every occurrence) are read newest first the same way, as summaries without the full report; switch **Read events** off if you only need errors.
- Projects' notifier API keys are never read into the warehouse.
- Left out for now: full event reports with breadcrumbs and metadata, pivots, trends and stability scores, release groups, comments.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (4,934 rows over 6 streams), new and changed data, and an incremental sync (156 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from BugSnag's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real BugSnag account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
