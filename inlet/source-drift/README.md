# Inlet source: Drift

A **Drift** source for [Rosetta Inlet](../core): reads conversations, messages, contacts, accounts, users, teams, playbooks and booked meetings of a [Drift](https://www.drift.com) organization through Drift's **REST API** (`https://driftapi.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the format cannot say: Drift has no list of all messages and no list of all contacts, so two read hooks take them from the conversations that changed, one conversation (or one contact) at a time. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Drift's API reference, in the shape it documents. This source has **not been run against a real Drift account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-drift-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Drift**, and fill in the form.

## Signing in

Drift takes the **access token** of an app installed to your own organization, sent as a Bearer token.

1. Sign in at [dev.drift.com](https://dev.drift.com) with your Drift account and **Build Your App** (give it a name such as `Rosetta Inlet`).
2. On **OAuth & Permissions**, pick the read scopes: `conversation_read`, `contact_read`, `user_read`, `account_read`, `playbook_read`, `team_read`, and the one for meetings.
3. Under **Activate Your App**, **Install App to Drift**, and copy the access token it shows.
4. Paste it into the form.

Drift's token for an app in your own organization does not run out. A token keeps the scopes it had when it was made: after changing scopes, install the app again and paste the new token. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | From your app at dev.drift.com (Install App to Drift). Kept in Studio's keystore. |
| Start date | none | Read conversations, and their messages and contacts, updated on or after this day (YYYY-MM-DD). Empty for all history. |
| Days of meetings ahead | `90` | Booked meetings are read from 30 days back up to this many days ahead. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `conversations` | `GET /conversations/list` | `id` | Incremental on `updated_at` (read newest first) |
| `messages` | `GET /conversations/{id}/messages` | `id` | Incremental on `created_at` |
| `contacts` | `GET /contacts/{id}` | `id` | Incremental on `last_conversation_at` |
| `accounts` | `GET /accounts` | `account_id` | Full refresh |
| `users` | `GET /users/list` | `id` | Full refresh |
| `teams` | `GET /teams/org` | `id` | Full refresh |
| `playbooks` | `GET /playbooks/list` | `id` | Full refresh |
| `meetings` | `GET /users/meetings/org` | `slug` | Full refresh |

- **Conversations** are read 50 to a page with Drift's `next` cursor. Drift's list takes no date filter and comes most recently updated first (a new message or a status change counts as an update), so reading stops at the first page that reaches back past the start (the saved cursor, or the start date); older conversations on that page are not kept. The newest conversation of the last sync comes again, since the cursor is inclusive. Drift's list gives each conversation's status, contact, inbox and times; participants, the playbook that started it and its tags are columns too, filled when Drift sends them.
- **Messages** are read for each conversation updated since the start, 50 to a page, and only those made on or after the start are kept, so a reopened old conversation gives only its new messages. One request per changed conversation (more for long ones): a first sync of a busy organization makes many requests.
- **Contacts**: Drift lists contacts only by email or by ID, so the source reads the contact of each conversation updated since the start, once, with that conversation's update time as `last_conversation_at`. Contacts who never had a conversation are not read. A contact Drift no longer has (404) is skipped. Named attributes are columns, and all of them, custom ones too, are in the `attributes` JSON column.
- **Accounts** are read 65 to a page (`index`, `size`), following Drift's `next`. Custom properties are a JSON column.
- **Meetings** are asked for in 7-day windows of meeting start time (`min_start_time`, `max_start_time`, up to 1,000 a window), from 30 days back (Drift's list keeps no older ones) to **Days of meetings ahead**. Meetings older than 30 days stay in the warehouse only if the stream is synced in append mode.
- **Playbooks** are only the enabled, active ones, as Drift lists them; Drift can keep that list for 10 minutes, and bot playbooks need a paid Drift plan.
- Times come from Drift as milliseconds since 1970 and are written as timestamps with a time zone. IDs are numbers, except account IDs and meeting slugs.
- Rate limits (HTTP 429) are waited out and retried. Drift does not publish its limits; Drift's docs say organizations with more than about 1,000 conversations a day may see the conversation list time out.
- Left out for now: conversation transcripts and attachments, custom attribute definitions, conversation reports and statistics, and GDPR exports.

## Tests

- `npm test`: the config has no problems, Bearer sign-in with the trimmed token, error texts, the conversation paging, its newest-first stop and start filtering, the account and meeting requests, the message and contact read hooks (changed conversations only, message paging, messages before the start left out, each contact once, a gone contact skipped), row mapping, **Test source** (signed in, a refused token, an empty token, a 401), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 260 conversations with 1,000 and more messages, 57-message conversations that take two pages, 120 contacts of which one is gone, 150 accounts, 12 users, 3 teams, 6 playbooks and 132 meetings, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,669 rows over 8 streams), new conversations, a new message, a closed conversation, a new contact, user, account and meeting, and an incremental sync (23 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Drift's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Drift account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
