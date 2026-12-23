# Inlet source: Dropbox

A **Dropbox** source for [Rosetta Inlet](../core): reads the account, space usage, file and folder listings, shared links, shared folders and file requests of a Dropbox account, and the team info, members, groups and activity log of a Dropbox team, through **Dropbox API v2** (`https://api.dropboxapi.com/2`).

It reads **metadata only** (names, paths, sizes, times, sharing): it never downloads file contents, and it only reads.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Dropbox's API reference (the route and type definitions Dropbox publishes), in the shape it documents. This source has **not been run against a real Dropbox account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-dropbox-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Dropbox**, and fill in the form.

## Signing in

Make an app in the Dropbox App Console (dropbox.com/developers/apps → **Create app**):

- **Scoped access**, and **Full Dropbox** (or **App folder** to read only the app's own folder).
- For a Dropbox team (Business), pick a **team-scoped** app to read the team info, members, groups and activity log; a team admin authorizes it.
- On the **Permissions** tab, tick the read scopes for what you sync: `account_info.read`, `files.metadata.read`, `sharing.read` and `file_requests.read`; for a team app also `team_info.read`, `members.read`, `groups.read` and `events.read` (and `team_data.member` to read a member's files). Submit.

Then pick how to sign in with **Sign in with**:

- `oauth` (for everyday syncs): the app key and app secret (**Settings** tab) and a **refresh token**: authorize the app once with `token_access_type=offline` (`https://www.dropbox.com/oauth2/authorize?client_id=<app key>&response_type=code&token_access_type=offline`), then exchange the code at `https://api.dropboxapi.com/oauth2/token` (`grant_type=authorization_code`). Dropbox does not replace the refresh token when it is used, so it keeps working until the app is disconnected. The source gets a new short-lived access token from it as needed.
- `access_token` (for a quick try): **Generate access token** on the app's Settings tab. Dropbox makes it run out after about four hours.

**Account**: `user` for an app that reads one account; `team` for a team-scoped app. A team app reads the team streams; with a **Team member ID** (`dbmid:…`, from the `team_members` stream) it also reads that member's files, shared links, shared folders and file requests, sending `Dropbox-API-Select-User`. If Account does not match the app, **Test source** says which to pick.

The app secret, refresh token and access token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | `oauth` | `oauth`: app key, secret and refresh token. `access_token`: a generated token (about four hours). |
| App key, App secret, Refresh token | | OAuth only. |
| Access token | | access_token only. |
| Account | `user` | `user` or `team` (a team-scoped app). |
| Team member ID | none | Team only, optional: whose files, links and file requests to read. |
| Folder | the whole account | The folder to list, with everything below it, like `/Projects`. |
| Start date | none | Team activity log events from this day (YYYY-MM-DD); on incremental syncs, files saved from this day. Empty for all history. |

## Streams

| Stream | Route | Key | Sync |
|---|---|---|---|
| `account` | `users/get_current_account` | `account_id` | Full refresh |
| `space_usage` | `users/get_space_usage` | none | Full refresh |
| `files` | `files/list_folder` (recursive) and `/continue` | `id` | Incremental on `server_modified` |
| `shared_links` | `sharing/list_shared_links` | `url` | Full refresh |
| `shared_folders` | `sharing/list_folders` and `/continue` | `shared_folder_id` | Full refresh |
| `file_requests` | `file_requests/list_v2` and `file_requests/list/continue` | `id` | Full refresh |
| `team_info` | `team/get_info` (team) | `team_id` | Full refresh |
| `team_members` | `team/members/list` and `/continue` (team) | `team_member_id` | Full refresh |
| `team_groups` | `team/groups/list` and `/continue` (team) | `group_id` | Full refresh |
| `team_events` | `team_log/get_events` and `/continue` (team) | `event_id` | Incremental on `timestamp` |

- Every route is a POST with a JSON body; a list is read on by sending only the cursor of the last answer to the route's continue endpoint, until `has_more` is false.
- **Files** lists the whole tree under **Folder** (2,000 entries to a page, files and folders; deleted entries are left out). Files have `size`, `server_modified`, `client_modified`, `rev` and Dropbox's `content_hash`; folders have no modification time. Each sync lists the whole tree again (Dropbox has no "changed since" filter for a listing); an incremental sync keeps only files saved on or after the saved cursor, and every folder. A file that was deleted or moved away stays in the warehouse with its last values (an incremental sync does not see deletions); a full refresh replaces the table.
- **Team members** includes removed members (`status` = `removed`); `role` is the admin tier.
- **Team events** (the activity log, which needs `events.read` and a team admin) are asked for from the saved cursor (inclusive) to the time the sync started, so the pages end; the first sync starts at **Start date**, or at the beginning of the log. Dropbox's events have no ID, so `event_id` is a hash of the whole event; `actor`, `origin`, `context`, `participants`, `assets` and `details` are JSON. The log may answer a page with no events that still has more; the source reads on.
- Dropbox's unions (`account_type`, `status`, `role`, `access_type` …) are read from their `.tag`. Times are timestamps with a time zone.
- Errors: Dropbox answers 400 with plain text and 409 with an `error_summary`; both are shown as they are. Rate limits (HTTP 429, with `Retry-After`) are waited out and retried.
- Left out for now: file contents, file revisions, file properties and tags, Paper docs, shared folder members, team folders, team namespaces, devices and linked apps.

## Tests

- `npm test`: the config has no problems, the folder path, the bodies of first and next pages, the activity log's time range, the event key, which streams a user or team app reads, row mapping, settings checks, **Test source** (a user app, a team app set to user and the other way round, a wrong secret, a refused token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: the token endpoint and a team with one member's 40 folders and 2,560 files (two pages), 150 shared links, 30 shared folders, 12 file requests, 1,250 members (50 removed), 40 groups and 3,000 activity log events (with an empty page that has more), and one 429) through the Inlet core into a DuckDB warehouse: check, a refused refresh token, discover, a first sync (7,085 rows over 10 streams), then 3 new files, 2 changed and 1 deleted, a new shared link, file request, 2 members and 5 events, and an incremental sync (46 file rows, 6 events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written by hand from Dropbox's own API reference (API v2), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Dropbox account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
