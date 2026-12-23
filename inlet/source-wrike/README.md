# Inlet source: Wrike

A **Wrike** source for [Rosetta Inlet](../core): reads the account, contacts, spaces, folders, projects, tasks, time logs, comments, workflows, custom statuses and custom fields of a Wrike account through Wrike's **REST API v4** (`https://<host>/api/v4`, where the host is your account's data center: `www.wrike.com`, `app-eu.wrike.com` or `app-us2.wrike.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one small hook in [hooks.js](hooks.js) that stops a sync when a comment request may have been cut off (see the notes). It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Wrike's API reference, in the shape it documents. This source has **not been run against a real Wrike account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-wrike-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Wrike**, and fill in the form.

## Signing in

A **permanent access token**, sent as `Authorization: Bearer <token>`. A permanent token never expires; it reads everything its user can see in the account.

1. In Wrike, click your profile picture → **Apps & Integrations** → **API**.
2. Make an app (any name, for example `Rosetta Inlet`), or open one you have.
3. Under **Permanent access token**, click **Create token**, type your password, and copy the token at once: Wrike shows it only once.
4. Paste it into the form, and type the **Wrike host**: the start of your Wrike address in the browser (`www.wrike.com`, `app-eu.wrike.com` or `app-us2.wrike.com`). Pasting the whole address works too.

A token works only on its own data center: on another host Wrike answers 401 (*Access token is unknown or invalid*), and **Test source** says to check the host. For the narrowest access, make the token as a user who sees only the spaces you want to read. Wrike revokes a token when its user resets their password or is deactivated. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Permanent access token | required | Kept in Studio's keystore. |
| Wrike host | `www.wrike.com` | `www.wrike.com`, `app-eu.wrike.com` or `app-us2.wrike.com`, as in your Wrike address; the whole address works too. |
| Start date | none | Read tasks and time logs changed, and comments made, on or after this day (YYYY-MM-DD). Empty for all tasks and time logs, and the last 7 days of comments. |
| Days per comment request | `7` | Comments are asked for in windows of this many days (1 to 7; Wrike allows at most 7). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `account` | `GET /account` | `id` | Full refresh |
| `contacts` | `GET /contacts` | `id` | Full refresh |
| `spaces` | `GET /spaces?withArchived=true` | `id` | Full refresh |
| `folders` | `GET /folders?project=false` | `id` | Full refresh |
| `projects` | `GET /folders?project=true` | `id` | Full refresh |
| `tasks` | `GET /tasks` | `id` | Incremental on `updated_date` |
| `timelogs` | `GET /timelogs` | `id` | Incremental on `updated_date` |
| `comments` | `GET /comments` | `id` | Incremental on `created_date` |
| `workflows` | `GET /workflows` | `id` | Full refresh |
| `custom_statuses` | `GET /workflows` (each workflow's `customStatuses`) | `id` | Full refresh |
| `custom_fields` | `GET /customfields` | `id` | Full refresh |

- **Tasks** are asked for with `updatedDate={"start":"<cursor>"}` (Wrike's time format, `yyyy-MM-ddTHH:mm:ssZ`), oldest change first (`sortField=UpdatedDate&sortOrder=Asc`), subtasks included (`subTasks=true`), 1,000 to a page (`pageSize`, Wrike's most) with `nextPageToken`. The optional fields asked for are the assignees (`responsible_ids`), authors, followers, shared users, parent folders, super and sub tasks, dependencies, the brief description, custom fields, metadata, attachments, recurrence, billing type, custom item type and effort allocation; the full HTML description is left out.
- **Time logs** are asked for the same way on `updatedDate` (1,000 to a page), in no documented order.
- Wrike's date filters include their start, so each incremental sync reads the record at the saved cursor again (it is kept once).
- **Comments** have only a filter on when they were made, `createdDate`, which Wrike allows over at most 7 days, so they are asked for in windows of **Days per comment request** from the start date (or the saved cursor) to now; with no start date, the first sync reads the last 7 days. Edited comments are not read again (Wrike's `updatedDate` on comments is the creation time). Comments come as plain text (`plainText=true`). Wrike answers at most 1,000 comments per request and has no next page: when a window comes back with 1,000, the sync stops with an error that says to lower **Days per comment request**, rather than keep part of them (the hook in `hooks.js`).
- **Folders** and **projects** are both read from `/folders`, apart (`project=false` and `project=true`; the filter also makes Wrike page the list), 1,000 to a page. Wrike documents only an `updatedDate` filter and no update time on folders, so they are read whole. Projects add `project_*` columns (status, owners, dates, budget and costs). Folder columns that Wrike's reference does not list for this list (`account_id`, `permalink`, `workflow_id`, `parent_ids`, `created_date`, `updated_date`) are filled when Wrike sends them.
- **Contacts** include groups (`member_ids`) and deleted users (`deleted`); `role`, `admin`, `owner`, `external` and `active` come from the contact's first profile, which is this account's.
- **Spaces** include archived ones. **Custom statuses** are one row per status, with the workflow in `workflow_id`.
- Lists of IDs, custom fields, metadata and settings are JSON. Times are timestamps with a time zone; a task's `start_date` and `due_date` stay as Wrike writes them (local time, no zone).
- Rate limits (HTTP 429; Wrike allows 400 requests a minute per token) are waited out and retried.
- Left out for now: attachments, approvals, dependencies as rows, task and folder field history, timelog categories, job roles, work schedules, invitations and audit logs (Enterprise), and data that needs Wrike's DataHub or BI export.

## Tests

- `npm test`: the config has no problems, the host (typed alone or as a whole address), Bearer sign-in, error texts, the `updatedDate` filter in Wrike's format, sorting and paging, comment windows and the 1,000-comment stop, row mapping, **Test source** (the right data center, the wrong one, a refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 12 contacts, 3 spaces (1 archived), 14 folders, 6 projects, 2,300 tasks (100 subtasks), 1,100 time logs, 1,800 comments, 2 workflows with 10 custom statuses and 5 custom fields, on the EU data center, with paging tokens tied to their filters and one 429) through the Inlet core into a DuckDB warehouse: check, a token refused on the wrong data center, discover, a first sync (4,963 rows over 11 streams), new and changed tasks, time logs and comments, and an incremental sync (15 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Wrike's own API reference (REST API v4), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Wrike account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
