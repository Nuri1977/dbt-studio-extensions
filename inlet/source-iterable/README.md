# Inlet source: Iterable

An **Iterable** source for [Rosetta Inlet](../core): reads campaigns, lists, templates, channels, message types and journeys, and exports email sends, opens, clicks, bounces and unsubscribes, push sends, SMS sends, purchases, custom events and users of an Iterable project through Iterable's **REST API** (`https://api.iterable.com`, or `https://api.eu.iterable.com` for a project in the EU data center).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the config cannot say: the data export answers newline-delimited JSON with times written `2026-07-08 19:50:00 +00:00`, and exported events have no ID of their own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Iterable's API reference, in the shape it documents. This source has **not been run against a real Iterable project yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-iterable-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Iterable**, and fill in the form.

## Signing in

Iterable takes an **API key** of one project, sent in the `Api-Key` header (never in the address).

1. In Iterable, open **Integrations → API Keys** (you need to be an org admin or have the *Manage Integrations* permission).
2. **New API Key**, give it a name (`Rosetta Inlet`) and pick the type **Server-side**. A **Read-only** key also reads campaigns, lists, templates, channels, message types and journeys (GET endpoints only); Iterable's key page does not say whether it may use the data export, so use a Server-side key for the event and user streams.
3. Copy the key and paste it in the form, and pick the project's **data center**: `us`, or `eu` for a project in Iterable's EU data center (EDC). A key works only in its own project's data center.

The key is kept in Studio's keystore. JWT-enabled keys are not supported.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A Server-side key of the project. Kept in Studio's keystore. |
| Data center | `us` | `us` (api.iterable.com) or `eu` (api.eu.iterable.com). |
| Start date | last 30 days | Export events, and users updated, from this day on (YYYY-MM-DD). |
| Days per export request | `7` | How many days of each event type one export request asks for (1 to 90). |
| Days read again | `1` | Each incremental sync also exports this many days before the newest record it has, for events that reach Iterable late. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `campaigns` | `GET /api/campaigns` | `id` | Full refresh |
| `lists` | `GET /api/lists` | `id` | Full refresh |
| `templates` | `GET /api/templates` | `template_id` | Full refresh |
| `channels` | `GET /api/channels` | `id` | Full refresh |
| `message_types` | `GET /api/messageTypes` | `id` | Full refresh |
| `journeys` | `GET /api/journeys` | `id` | Full refresh |
| `email_sends` | `GET /api/export/data.json?dataTypeName=emailSend` | `event_key` | Incremental on `created_at` |
| `email_opens` | `… dataTypeName=emailOpen` | `event_key` | Incremental on `created_at` |
| `email_clicks` | `… dataTypeName=emailClick` | `event_key` | Incremental on `created_at` |
| `email_bounces` | `… dataTypeName=emailBounce` | `event_key` | Incremental on `created_at` |
| `email_unsubscribes` | `… dataTypeName=emailUnSubscribe` | `event_key` | Incremental on `created_at` |
| `push_sends` | `… dataTypeName=pushSend` | `event_key` | Incremental on `created_at` |
| `sms_sends` | `… dataTypeName=smsSend` | `event_key` | Incremental on `created_at` |
| `purchases` | `… dataTypeName=purchase` | `event_key` | Incremental on `created_at` |
| `custom_events` | `… dataTypeName=customEvent` | `event_key` | Incremental on `created_at` |
| `users` | `… dataTypeName=user` | `user_key` | Incremental on `profile_updated_at` |

- **Campaigns** and **journeys** are asked for with `page` and `pageSize` (1,000 campaigns, 100 journeys a page), following each answer's `nextPageUrl`. **Templates** are asked for once for each template type (`templateType` Base, Blast, Triggered and Workflow), which becomes the `template_type` column. Lists, channels and message types come whole.
- The **export streams** use Iterable's synchronous data export, `GET /api/export/data.json`, in time windows of **Days per export request** from the start date (or the newest record already read, less **Days read again**) to now, with `startDateTime` (inclusive) and `endDateTime` (exclusive) written `yyyy-MM-dd HH:mm:ss +00:00` (UTC). Each window of each type is one request; the export answers one JSON record a line. For users the window is on the time the profile was last updated (`profileUpdatedAt`), so a user changed since the last sync is exported again and replaces their row.
- Exported events have no ID of their own, so each gets **`event_key`**, a SHA-1 hash of the record (with its fields in a fixed order); a record exported twice (in a day read again) gets the same key and is kept once. Users are keyed by `userId`, or by email in a project that has none (`user_key`).
- Common fields become columns (`email`, `user_id`, `campaign_id`, `template_id`, `message_id`, `message_type_id`, `channel_id`, `content_id`, ...), with a few per type (the click's `url`, a purchase's `total` and `items`, a custom event's `event_name` and `data_fields`); the whole exported record is kept in the **`data`** JSON column, so project-specific fields (a user's data fields, for example) are there.
- Times: campaign, list, message type and journey times are epoch milliseconds in the API, template times ISO text, export times Iterable's own text; all become timestamps with a time zone.
- Rate limits (HTTP 429) are waited out with the server's `Retry-After` (or a growing wait) and retried, up to 8 times; Iterable's per-endpoint limits are in its API Explorer. An export request may take up to 5 minutes. On a busy project, a smaller **Days per export request** keeps each answer small; Iterable's asynchronous export (`/api/export/start`) is meant for very large exports and is not used here.
- Left out for now: in-app, web push, WhatsApp and other event types (push opens and bounces, SMS bounces and replies, hosted unsubscribe clicks ...), catalogs, list members, experiments and their metrics, snippets, campaign metrics, and template contents.

## Tests

- `npm test`: the config has no problems, the data center and host, `Api-Key` sign-in, error texts, the export's time format, NDJSON parsing and keys, export windows and data types, row mapping, **Test source** (a US key, the wrong data center, a refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: a US project with 2,350 campaigns, 12 lists, 100 templates, 4 channels, 6 message types, 130 journeys and 40 days of events of nine types and user updates, with paging and one 429) through the Inlet core into a DuckDB warehouse: check, the key refused by the other data center, discover, a first sync (4,897 rows over 16 streams), new and late events and updated users, and an incremental sync (108 rows in the export streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Iterable's own API reference (API Explorer, its raw specification and its support articles), in the shape they document; it was not captured from a real project.
- **Not tested against a real Iterable project yet**, and not yet run in the desktop app. A run with a real project may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
