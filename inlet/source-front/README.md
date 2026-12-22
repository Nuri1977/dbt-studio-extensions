# Inlet source: Front

A **Front** source for [Rosetta Inlet](../core): reads conversations, their messages, contacts, accounts, events, inboxes, teammates, teams and tags of a Front company through the Front Core API (`https://api2.frontapp.com`), as Front documents it in December 2026 (the Core API has no version in its address).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-front-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Front**, and fill in the form.

## Signing in

A Front API token, sent as a bearer token and kept in Studio's keystore. An admin makes one under **Settings → Developers → API tokens → Create API token**:

1. Feature: **Access resources**, with the **Read** permission only.
2. Namespaces: **Global resources** (teams, company tags, teammates) and **Shared resources** with **All shared workspaces** (shared inboxes and their conversations). Private inboxes are read only when their teammate has turned on API access and **Private resources** is picked too.
3. Copy the token when it is shown; Front shows it once.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Settings → Developers → API tokens. Kept in Studio's keystore. |
| Start date | none | Conversations and contacts changed, and messages and events made, on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `conversations` | `GET /conversations` | `id` | `updated_at` |
| `messages` | `GET /conversations/{id}/messages` | `id` | `created_at` |
| `contacts` | `GET /contacts` | `id` | `updated_at` |
| `accounts` | `GET /accounts` | `id` | full refresh |
| `events` | `GET /events` | `id` | `emitted_at` |
| `inboxes` | `GET /inboxes` | `id` | full refresh |
| `teammates` | `GET /teammates` | `id` | full refresh |
| `teams` | `GET /teams` | `id` | full refresh |
| `tags` | `GET /tags` | `id` | full refresh |

- Pages are followed by Front's `_pagination.next` link (with its `page_token`), 100 to a page (15 for events, Front's limit there).
- **Conversations**: Front lists them most recently updated first and has no "changed since" filter on the list, so the stream keeps the conversations changed at or after where the read starts and stops at the first page that reaches it. Front orders this list by your company's bump settings, so a change that does not bump a conversation (a tag, for example) may only show on a full refresh.
- **Messages**: read conversation by conversation, oldest first, for the conversations changed since where the read starts (all of them on the first sync); messages older than the saved cursor are dropped. The first sync sends one request per conversation, which is slow on Front's rate limits (50 to 200 requests a minute for the whole company, depending on the plan): set a start date for a large account.
- **Contacts**: `q[updated_after]`, oldest change first. **Events**: `q[after]`, oldest first; the event's conversation, source and target are kept as ids and types (the whole objects are in the other streams). Events go back to the start of the account when there is no start date, which can take long at 15 to a page.
- Conversation tags and links, contact lists and message attachments are lists of ids (or file names); custom fields, recipients, handles and metadata are kept as JSON. Times are Front's seconds with decimals, written as timestamps.
- Rate limits (HTTP 429) are waited out with Front's Retry-After and retried.
- Left out for now: conversation comments, followers and inboxes, contact notes, channels, rules, message templates, analytics exports, and asking for trashed conversations by status (`q[statuses]`); the stream reads the list as Front returns it by default.

## Tests

- `npm test`: the config has no problems, row mapping, the stop at the start, which conversations' messages are read, the time filters, sign-in, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 100 conversations with 376 messages (one thread of 130, read in two pages), 350 contacts, 40 accounts, 300 events, 6 inboxes, 12 teammates, 3 teams and 30 tags, served with Front's `_pagination.next` links, its sort and filter parameters, times as seconds with decimals, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,217 rows over 9 streams), new and changed data, and an incremental sync (132 rows: 8 conversations, 12 messages, 6 contacts and 13 events, each with the newest record of the last sync again, and the full-refresh streams again; messages of 8 conversations only). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Front's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Front account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
