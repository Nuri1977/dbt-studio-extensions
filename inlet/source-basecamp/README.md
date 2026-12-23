# Inlet source: Basecamp

A **Basecamp** source for [Rosetta Inlet](../core): reads projects, people, to-do lists, to-dos, messages, comments, documents, uploads, schedule entries, card table cards and check-in answers of a Basecamp account through the **Basecamp API** (the "bc3" API that serves Basecamp 3, 4 and 5, at `https://3.basecampapi.com/<account ID>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the OAuth sign-in. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Basecamp's API reference (github.com/basecamp/bc3-api), in the shape it documents. This source has **not been run against a real Basecamp account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-basecamp-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Basecamp**, and fill in the form.

## Signing in

Basecamp's API takes OAuth 2 tokens only. Two ways, picked with **Sign in with**:

- `oauth` (best for a sync that runs for months):
  1. Register an app at [launchpad.37signals.com/integrations](https://launchpad.37signals.com/integrations). You get a **client ID** and **client secret**; the redirect URI can be a placeholder such as `http://localhost/oauth` if you have none.
  2. Open `https://launchpad.37signals.com/authorization/new?response_type=code&client_id=<client ID>&redirect_uri=<redirect URI>` in a browser, sign in and allow the app. Basecamp sends you to the redirect URI with `?code=…` in the address.
  3. Trade the code for tokens: `POST https://launchpad.37signals.com/authorization/token` with `grant_type=authorization_code`, `client_id`, `client_secret`, `redirect_uri` and `code`. The answer has an `access_token` and a `refresh_token`.
  4. Paste the client ID, client secret and refresh token into the form. Access tokens last two weeks; the sign-in hook gets a new one from the refresh token when it needs one. If Launchpad ever answers with a different refresh token, the hook keeps the newest in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.
- `access_token`: paste a token as it is, such as a Basecamp **personal access token** (`bc_at_…`), or an OAuth access token (which stops working after two weeks).

Type the **account ID** too: the number after the domain when you are signed in to Basecamp (`999999999` for `https://3.basecamp.com/999999999/projects`); the whole address works. `GET https://launchpad.37signals.com/authorization.json` with the access token lists your accounts (`product: "bc3"`).

Basecamp asks every API client to send a `User-Agent` with the app's name and a way to reach whoever runs it, and answers 400 without one. The source sends `Rosetta Inlet (<contact>)`, with the **Contact for Basecamp** you type (your email address is best), or this source's documentation address when it is empty.

Secrets (client secret, refresh token, access token) are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | The number after the domain of a signed-in page; the whole address works too. |
| Sign in with | `oauth` | `oauth`: client ID, secret and refresh token of a Launchpad app. `access_token`: a token you paste. |
| Client ID, Client secret, Refresh token | none | OAuth only. |
| Access token | none | `access_token` only. |
| Contact for Basecamp | this source's documentation address | Your email or your app's address, sent in the `User-Agent` header. |
| Project IDs | every active project | Read project records of these projects only (IDs separated by commas). |
| Start date | none | Read project records changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `projects` | `GET /projects.json` (`status=active`, then `archived`) | `id` | Full refresh |
| `people` | `GET /people.json` | `id` | Full refresh |
| `todolists` | `GET /projects/recordings.json?type=Todolist` | `id` | Incremental on `updated_at` |
| `todos` | `… type=Todo` | `id` | Incremental on `updated_at` |
| `messages` | `… type=Message` | `id` | Incremental on `updated_at` |
| `comments` | `… type=Comment` (comments on any recording) | `id` | Incremental on `updated_at` |
| `documents` | `… type=Document` (Docs & Files) | `id` | Incremental on `updated_at` |
| `uploads` | `… type=Upload` (files' details, not their contents) | `id` | Incremental on `updated_at` |
| `schedule_entries` | `… type=Schedule::Entry` | `id` | Incremental on `updated_at` |
| `card_table_cards` | `… type=Kanban::Card` | `id` | Incremental on `updated_at` |
| `checkin_answers` | `… type=Question::Answer` (Automatic Check-ins) | `id` | Incremental on `updated_at` |

- The nine project-record streams use Basecamp's recordings endpoint, which lists one kind of record across every active project you can see (or the **Project IDs** you list), sorted by last change, newest first (`sort=updated_at&direction=desc`). The API has no "changed since" filter, so an incremental sync reads from the newest change back and stops after the first page that reaches past the saved cursor (or the start date); records older than that are dropped. The record at the cursor is read again each time.
- Every recording has its project (`project_id`, `project_name`), its parent (`parent_id`, `parent_type`, `parent_title`: the to-do list of a to-do, the message of a comment, the column of a card), its creator, `status`, `visible_to_clients`, `created_at`, `updated_at` and `app_url`. Rich text (`content` of messages, comments, documents and check-in answers; descriptions) is HTML as Basecamp keeps it. Assignees and schedule participants are lists of person IDs (JSON); card steps are JSON.
- Only **active** records of **active** projects are read. A record moved to the trash or archived leaves the list, so it stays in the warehouse as it was last read; records of archived projects are not read (the projects themselves are).
- Lists are paged as Basecamp pages them (15, 30, 50, then 100 a page), following the `rel="next"` link of each answer's `Link` header.
- `email_address` of people is in full only for account admins and owners (and the person themselves); Basecamp redacts it for everyone else.
- Rate limits (HTTP 429, about 50 requests per 10 seconds per IP) are waited out with Basecamp's `Retry-After`, and 5xx answers retried.
- Left out for now: to-do list groups, subtasks, card table columns and steps as their own tables, schedules and message boards themselves, chat (Campfire) lines, vaults, timesheets, events, and the HTTP caching (`ETag`/`If-Modified-Since`) the API offers.

## Tests

- `npm test`: the config has no problems, the account ID (also a pasted address), the `User-Agent`, project IDs, both sign-ins and their settings problems, the sign-in hook (Launchpad's refresh request, a replaced refresh token kept in the keystore and used next time), the recordings request, record filter and early stop, row mapping, **Test source** (a pasted token, a wrong account, a refused token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Launchpad's token endpoint and 15 projects (3 archived), 40 people and 3,170 recordings of nine kinds (430 last changed before the start date), with geared Link-header paging and one 429) through the Inlet core into a DuckDB warehouse: check, refused refresh token, discover, a first sync (2,805 rows over 11 streams), new and changed to-dos, a new comment, a message moved to the trash, a changed card, a new person and project, and an incremental sync (16 rows in the incremental streams, each reading one page). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Basecamp's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Basecamp account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
