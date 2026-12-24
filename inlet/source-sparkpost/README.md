# Inlet source: SparkPost

A **SparkPost** source for [Rosetta Inlet](../core): reads the message events (injections, deliveries, opens, clicks, bounces ...), templates, sending domains, recipient lists and suppression list of a SparkPost account through the **SparkPost API v1 (`https://api.sparkpost.com/api/v1`, or `api.eu.sparkpost.com` for EU accounts)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from SparkPost's API reference, in the shape it documents. This source has **not been run against a real SparkPost account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sparkpost-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SparkPost**, and fill in the form.

## Signing in

In SparkPost, open **Configuration → API Keys** and make a key with read access to Message Events, Templates, Sending Domains, Recipient Lists and Suppression Lists. It is sent as the `Authorization` header. Pick the **eu** region for accounts at app.eu.sparkpost.com. **Test source** asks for one message event of the last day (`GET /events/message`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A SparkPost API key with the read access above. |
| Region | `us` | `eu` for app.eu.sparkpost.com accounts. |
| Start date | none | Read message events from this day (YYYY-MM-DD) on the first sync. SparkPost keeps message events for 10 days, so an earlier day reads the last 10 days. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `message_events` | `GET /events/message` | `event_id` | Incremental on `timestamp` |
| `templates` | `GET /templates` | `id` | Full refresh |
| `sending_domains` | `GET /sending-domains` | `domain` | Full refresh |
| `recipient_lists` | `GET /recipient-lists` | `id` | Full refresh |
| `suppression_list` | `GET /suppression-list` | `recipient`, `type` | Full refresh |

- Message events are asked `from` the start date or the saved `timestamp` (to the minute, and never further back than SparkPost's 10 days), 10,000 a page, following `links.next`. Events older than where the read started are dropped.
- **Sync often**: SparkPost keeps message events for 10 days only, so a source synced less often than that misses events.
- Left out for now: metrics, webhooks, subaccounts, IP pools and transmissions.

## Tests

- `npm test`: the config has no problems, sign-in and regions, error texts, the `from` window, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (13,923 rows over 5 streams, with one rate limit answer), new data, and an incremental sync (12,518 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from SparkPost's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real SparkPost account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
