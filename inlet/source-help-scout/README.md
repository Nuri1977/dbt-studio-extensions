# Inlet source: Help Scout

A **Help Scout** source for [Rosetta Inlet](../core): reads conversations, threads, customers, inboxes, inbox folders, users, teams, tags and workflows of a Help Scout account through Help Scout's **Inbox API** (also called the Mailbox API; `https://api.helpscout.net`): the **v3** endpoints for conversations and customers, the **2.0** endpoints for the rest.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Help Scout's API reference, in the shape it documents. This source has **not been run against a real Help Scout account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-help-scout-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Help Scout**, and fill in the form.

## Signing in

Help Scout signs an app in with OAuth 2.0 **client credentials**: the source sends the app's ID and secret to `POST /v2/oauth2/token` and uses the access token it gets back (valid for two days; a new one is asked for when it runs out or is refused).

1. In Help Scout, click your profile picture → **Your Profile → My Apps → Create My App**.
2. Give it a name (`Rosetta Inlet`). The form asks for a redirect URL; client credentials do not use it, so any address of yours works (`https://example.com`).
3. **Create**, then copy the **App ID** and **App Secret** into the form.

The app reads as the user who made it: it sees the inboxes that user can see, and the user must stay an active user of the account. To read every inbox, make the app as an Account Owner or Administrator. Customers need the user's permission to see the contacts and companies directory. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| App ID | required | From your profile → My Apps. |
| App Secret | required | From your profile → My Apps. Kept in Studio's keystore. |
| Inbox IDs | all | IDs of the inboxes whose conversations and threads to read, separated by commas (`123456, 234567`); the number in an inbox's address (`secure.helpscout.net/mailbox/123456`). Empty for every inbox the app's user can see. |
| Start date | none | Read conversations, threads and customers changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Hours to read again | `1` | Each incremental sync also asks for conversations and customers changed this many hours before the last sync, because Help Scout's lists can take a few minutes to show a change. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `conversations` | `GET /v3/conversations` | `id` | Incremental on `synced_at` (filtered with `modifiedSince`) |
| `threads` | `GET /v3/conversations?embed=threads` | `id` | Incremental on `synced_at` (filtered with `modifiedSince`) |
| `customers` | `GET /v3/customers` | `id` | Incremental on `updated_at` (filtered with `modifiedSince`) |
| `mailboxes` | `GET /v2/mailboxes` | `id` | Full refresh |
| `mailbox_folders` | `GET /v2/mailboxes/{id}/folders` | `mailbox_id`, `id` | Full refresh |
| `users` | `GET /v2/users` | `id` | Full refresh |
| `teams` | `GET /v2/teams` | `id` | Full refresh |
| `tags` | `GET /v2/tags` | `id` | Full refresh |
| `workflows` | `GET /v2/workflows` | `id` | Full refresh |

- **Conversations** are asked for in every status (`status=all`: active, pending, closed and spam), oldest first (`sortField=createdAt&sortOrder=asc`, which does not shift while paging), only of the named inboxes (`inboxId`), and only those changed after the start (`modifiedSince`, written to the second in UTC, as Help Scout asks). Pages follow the cursor in each answer's `_links.next`.
- Help Scout filters conversations on a change time it does not return (a conversation shows `userUpdatedAt`, the last change a user made, but not when a customer last replied). So the incremental cursor is `synced_at`, the time the sync that read the row started: the next sync asks for conversations changed after it, less **Hours to read again**. `user_updated_at` is there as a column too.
- **Threads** are read with their conversations (`embed=threads`), so a conversation that changed brings all its threads again; each thread carries its `conversation_id` and `mailbox_id`. Help Scout shortens Beacon chat threads in this list. This reads the conversation list a second time; leave the stream out if you do not need threads.
- **Customers** changed after the start (`modifiedSince`) come newest first (Help Scout's fixed order), following `_links.next`.
- The v2 lists are read 50 to a page (`page=1, 2, ...`) until the page object's last page. Inbox folders are read for each inbox in turn.
- Nested people, sources and times become columns (`assignee_id`, `primary_customer_email`, `source_type`, `customer_waiting_since`); tags are a JSON list of names; custom fields, cc and bcc, customer emails, phones and properties are JSON. Times are timestamps with a time zone.
- Rate limits (HTTP 429) are waited out and retried, up to 8 times with a growing pause. Help Scout names its wait in `X-RateLimit-Retry-After`, which the core does not read yet, so the pause is the core's own (1, 2, 4 ... up to 60 seconds).
- Help Scout plans to switch off the v2 conversation and customer lists on 1 March 2027; this source already uses the v3 ones.
- Left out for now: reports (Plus and Pro plans), custom fields and saved replies of an inbox, team members, customer addresses and social profiles, ratings as their own table (they are on `threads`), Docs and Beacon.

## Tests

- `npm test`: the config has no problems, client-credentials sign-in, the inbox setting, error texts, the v3 filters (`status`, `inboxId`, `modifiedSince` to the second, sort) and cursor paging, v2 page numbers, row mapping (conversations, threads with their conversation, customers), **Test source** (signed in, a refused secret, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 inboxes (2 named), 18 folders, 160 conversations with their threads, 140 customers, 55 users, 3 teams, 120 tags and 8 workflows, with token exchange, cursor and page paging, v2 names refused, and one 429) through the Inlet core into a DuckDB warehouse: check, refused secret, discover, a first sync (657 rows over 9 streams), a new conversation, a reply, a change in an inbox not read, a new and a changed customer, and an incremental sync. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Help Scout's own API reference (Inbox API v3 and 2.0), in the shape it documents; it was not captured from a real account. The token endpoint's answer to a wrong secret is not documented; the recorded API answers `401 { error: 'invalid_client', error_description }`.
- **Not tested against a real Help Scout account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
