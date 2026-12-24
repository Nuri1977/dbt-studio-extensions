# Inlet source: Postmark

A **Postmark** source for [Rosetta Inlet](../core): reads the server, message streams, templates, outbound messages, bounces and suppressions of a Postmark server through the **Postmark API** (`https://api.postmarkapp.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Postmark's API documentation, in the shape it documents. This source has **not been run against a real Postmark account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-postmark-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Postmark**, and fill in the form.

## Signing in

In Postmark, open **Servers → your server → API Tokens** and copy the **server API token** (not the account token). It is sent as the `X-Postmark-Server-Token` header and reads that one server; make one source per server. **Test source** reads the server (`GET /server`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Server API token | required | Kept in Studio's keystore. |
| Start date | none | Read outbound messages and bounces from this day. Empty for the last 45 days, Postmark's default retention. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `server` | `id` | | The server and its settings |
| `message_streams` | `id` | | Transactional, inbound and broadcast streams, archived ones too |
| `templates` | `template_id` | | Standard templates and layouts |
| `outbound_messages` | `message_id` | `received_at` | Sent messages (no bodies), read one day at a time |
| `bounces` | `id` | `bounced_at` | Bounces and spam complaints, read one day at a time |
| `suppressions` | `message_stream`, `email_address` | | Suppressed addresses of each sending stream |

Postmark filters messages and bounces by day in its own time zone (US Eastern), at most 10,000 a day. So each sync asks for whole days from the day before the newest time already read, and keeps only the records at or after it.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
