# Inlet source: Box

A **Box** source for [Rosetta Inlet](../core): reads users, groups, group memberships, the files, folders and web links under a folder, folder collaborations, trashed items, enterprise events, webhooks, retention policies and metadata templates of a Box enterprise, through the **Box API 2.0** (`https://api.box.com/2.0`).

It reads **metadata only** (names, paths, sizes, times, owners, sharing): it never downloads file contents, and it only reads.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a hook in [hooks.js](hooks.js) that walks the folder tree. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Box's API reference (the OpenAPI description Box publishes), in the shape it documents. This source has **not been run against a real Box enterprise yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-box-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Box**, and fill in the form.

## Signing in

Two ways, picked with **Sign in with**:

- `client_credentials` (for everyday syncs): in the Box Developer Console (app.box.com/developers/console) make a **Platform App** with **Server Authentication (Client Credentials Grant)**. On its **Configuration** page:
  - **App Access Level**: App + Enterprise Access.
  - **Application Scopes**: Read all files and folders stored in Box; Manage users and Manage groups (to read users, groups and memberships); Manage enterprise properties (to read enterprise events); Manage retention policies (Box Governance) and Manage enterprise properties for metadata templates.
  - **Advanced Features**: Make API calls using the as-user header, if you fill in **Read content as user**; Generate user access tokens, if you sign in as a user.
  
  Then a Box admin authorizes the app (Admin Console → Integrations → Platform Apps Manager → Add App, with the client ID). Fill in the **client ID** and **client secret** (Configuration → OAuth 2.0 Credentials) and **Sign in as**: `enterprise` with the **enterprise ID** (the app's General Settings, or Admin Console → Account & Billing), which signs in as the app's service account; or `user` with a managed user's ID. The source gets a new access token from Box as needed (Box makes each one last about an hour).
- `developer_token` (for a quick try): **Generate Developer Token** on the app's Configuration page. It is the developer's own token and Box makes it run out after 60 minutes.

The service account is a user of its own, with an empty **All Files** until content is shared with it. To read a person's content, fill in **Read content as user** with their user ID (the `users` stream lists them): the source sends it as the `As-User` header on the folder, collaboration and trash requests (it needs an admin or service account sign-in and the as-user feature above).

The client secret and developer token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | `client_credentials` | `client_credentials` or `developer_token`. |
| Client ID, Client secret | | client_credentials only. |
| Sign in as | `enterprise` | client_credentials only: `enterprise` (the service account) or `user`. |
| Enterprise or user ID | | client_credentials only. |
| Developer token | | developer_token only (60 minutes). |
| Read content as user | none | A user ID sent as `As-User` on the content streams. |
| Folder ID | `0` | The folder to walk, with everything below it; `0` is All Files. |
| Start date | none | Enterprise events from this day (YYYY-MM-DD); on incremental syncs, items changed from this day. Empty for all the events Box keeps. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `users` | `GET /users` (all users, marker paging) | `id` | Full refresh |
| `groups` | `GET /groups` | `id` | Full refresh |
| `group_memberships` | `GET /groups/{id}/memberships` | `id` | Full refresh |
| `folder_items` | `GET /folders/{id}/items`, folder by folder | `id` | Incremental on `modified_at` |
| `collaborations` | `GET /folders/{id}/collaborations` | `id` | Full refresh |
| `trashed_items` | `GET /folders/trash/items` | `id` | Full refresh |
| `events` | `GET /events?stream_type=admin_logs` | `event_id` | Incremental on `created_at` |
| `webhooks` | `GET /webhooks` | `id` | Full refresh |
| `retention_policies` | `GET /retention_policies` | `id` | Full refresh |
| `metadata_templates` | `GET /metadata_templates/enterprise` | `id` | Full refresh |

- Lists are read 1,000 to a page (Box's most), with marker paging (`usemarker`, `marker`, `next_marker`) where Box offers it and offset paging for groups and group memberships. Each list asks for its `fields` by name, since Box leaves fields out otherwise.
- **Folder items** walks the tree under **Folder ID**, one folder at a time (the hook `walkFolder`), and gives every file, folder and web link with `path` (below that folder, like `/Contracts/2025/a.pdf`), `folder_id`, size, SHA-1, version, owner, shared link and lock. Each sync walks the whole tree again (Box has no "changed since" filter for a listing); an incremental sync keeps only items changed on or after the saved cursor. An item that was deleted or moved out stays in the warehouse with its last values (an incremental sync does not see deletions); a full refresh replaces the table. A large tree takes one request per folder (and per 1,000 items).
- **Collaborations** are read for each folder that **folder_items** marks `has_collaborations`, so this stream walks the tree too. Pending invitations have `invite_email` and no `accessible_by`.
- **Group memberships** are read for each group in turn.
- **Events** are the enterprise events (`admin_logs`, which need an admin and Manage enterprise properties), asked for from the saved cursor (inclusive) to the time the sync started (`created_after`, `created_before`), 500 to a page, following `next_stream_position` until a page is empty (Box may answer fewer than 500 while more remain). Box keeps about a year of events. `source` and `additional_details` are JSON.
- Times are timestamps with a time zone (Box writes them with the zone's offset).
- Rate limits (HTTP 429, with `Retry-After`) are waited out and retried. Box's error message and code are shown as they are.
- Left out for now: file contents and versions, tasks and comments (one request per file), metadata instances, shared link details, legal holds, devices, sign requests, collections, and the user (non-enterprise) event stream.

## Tests

- `npm test`: the config has no problems, the time format, the folder walk (paths, markers, As-User, a folder seen twice, a marker that does not change), streams, keys, cursors and paging, row mapping, settings checks, **Test source** (a developer token, a user subject, a bad subject, an expired token), a regular user refused the admin streams, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: the token endpoint and an enterprise with 1,200 users (two pages), 25 groups with 1,582 memberships (one group of 1,050, two pages), a tree of 16 folders, 1,536 files (one folder of 1,200, two pages) and 2 web links, 6 collaborations, 20 trashed items, 1,400 enterprise events (a page shorter than the limit, then an empty one), 3 webhooks, 4 retention policies and 5 metadata templates, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (5,799 rows over 10 streams), then 2 new files, 1 changed, a new user, collaboration and 4 events, and an incremental sync (5 folder item rows, 5 events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written by hand from Box's own API reference (API 2.0), in the shape it documents; it was not captured from a real enterprise.
- **Not tested against a real Box enterprise yet**, and not yet run in the desktop app. A run with a real enterprise may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
