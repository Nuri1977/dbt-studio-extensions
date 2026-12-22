# Inlet source: Slack

A **Slack** source for [Rosetta Inlet](../core): reads users, channels, channel members and messages of a Slack workspace through Slack's Web API (`https://slack.com/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-slack-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Slack**, and fill in the form.

## Signing in

A bot token (starts with `xoxb-`) of a Slack app you make for your workspace (api.slack.com/apps → Create New App → OAuth & Permissions → Bot Token Scopes: `users:read`, `users:read.email`, `channels:read`, `channels:history`, and `groups:read`, `groups:history` for private channels), then **Install to Workspace**. Invite the app to each channel whose messages you want (`/invite @your-app`): Slack only lets a bot read the history of channels it is in. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Bot token | required | The Bot User OAuth Token (starts with xoxb-) of a Slack app installed in your workspace, with the scopes users:read, users:read.email, channels:read, channels:history (and groups:read, groups:history for private channels). Kept in Studio's keystore. |
| Channels | none | Only these channels, by their ID (like C0123456789), separated by commas. Empty for every channel the app can see. |
| Private channels | `false` | Also read private channels the app has been added to. |
| Start date | none | Messages sent on or after this day (YYYY-MM-DD). Empty for all history. |
| Look back (days) | `0` | On an incremental sync, read this many days of messages again, to pick up edits, reactions and new thread replies on recent messages. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `users` | `GET /users.list` | `id` | full refresh |
| `channels` | `GET /conversations.list` | `id` | full refresh |
| `channel_members` | `GET /conversations.members` | `channel_id, user_id` | full refresh |
| `messages` | `GET /conversations.history` | `channel_id, ts` | `sent_at` |

- Slack answers most errors with HTTP 200 and `ok: false`; the hook in `hooks.js` turns those into errors (a missing scope names the scope the app needs).
- Messages are read from the channels the app is in (`is_member`); other channels' messages are skipped, not an error. Messages are incremental by send time; edits, reactions and thread replies on older messages are not picked up unless **Look back** covers them. Thread replies themselves (`conversations.replies`) are not read in this version; `reply_count` and `latest_reply` are on the parent message.
- An app you make for your own workspace keeps Slack's normal limits. Since May 29, 2025, apps distributed to other workspaces outside the Slack Marketplace get at most one `conversations.history` request a minute with 15 messages each; this source is meant for an app of your own.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two pages of 230 users, seven channels (one archived, one private), 60 channel members and 600 messages across the three channels the app is in (450 over three pages), served with Slack's cursor paging and `ok`/`error` answers, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (896 rows over 4 streams), new and changed data, and an incremental sync (8 messages: 7 new and the newest one again, since `oldest` is inclusive). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Slack's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Slack workspace yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
