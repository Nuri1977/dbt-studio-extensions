# Inlet source: Redmine

Reads the projects, issues, time entries, versions, trackers, issue statuses and (with an administrator's key) users of a [Redmine](https://www.redmine.org) server, hosted or your own, into a warehouse, through Redmine's REST API.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Redmine's API documentation, in the shape it documents. This source has **not been run against a real Redmine account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-redmine-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Redmine**, and fill in the form.

## Signing in

1. **Redmine address**: the address you open Redmine at. An administrator must switch on **Administration → Settings → API → Enable REST web service**.
2. **API access key**: in Redmine, **My account → API access key → Show**. It reads what your user can see.
3. **Read users**: switch on only with an administrator's key; Redmine shows the users list to administrators alone.

**Test source** reads your own user. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Redmine address | required | The address you open Redmine at, such as https://redmine.example.com. An administrator must switch on Administration → Settings → API → Enable REST web service. |
| API access key | required | Kept in Studio's keystore. In Redmine, My account → API access key → Show. It reads what your user can see. |
| Start date | none | Read issues updated, and time entries spent, on or after this day (YYYY-MM-DD). Empty for everything. |
| Read users | `false` | Also read the users list. Redmine shows it only to administrators, so switch it on only with an admin's key. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `projects` | `id` |  | Projects |
| `issues` | `id` | `updated_on` | Issues of every status, with project, tracker, status, priority, author and assignee as id and name |
| `time_entries` | `id` | `spent_on` | Time entries, with project, issue, user and activity |
| `versions` | `id` |  | Versions (milestones) of each project |
| `trackers` | `id` |  | Trackers |
| `issue_statuses` | `id` |  | Issue statuses |
| `users` | `id` |  | Users of every status (only with Read users) |

Issues are read oldest change first with Redmine's `updated_on` filter, from an hour before the newest one read; time entries from the day before the newest one read, with `from`. The other streams are read whole on each sync, 100 rows a page with `limit` and `offset`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
