# Inlet source: Customer.io

A **Customer.io** source for [Rosetta Inlet](../core): reads campaigns, campaign actions, newsletters, API-triggered broadcasts, segments and their members, transactional messages, sender identities, snippets, message deliveries and activities of a Customer.io workspace through Customer.io's **App API** (`https://api.customer.io/v1`, or `https://api-eu.customer.io/v1` for an EU account).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Customer.io's App API reference, in the shape it documents. This source has **not been run against a real Customer.io account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-customerio-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Customer.io**, and fill in the form.

## Signing in

The App API takes an **App API key** of the workspace, sent as a Bearer token. Customer.io's reference calls the newer ones private keys (they start with `sk_`); older App API keys work too. The Track API's site ID and API key do **not** work here.

1. In Customer.io, open **Settings → Account settings → API credentials** (the API Credentials page).
2. Under **App API keys**, **Create App API key**, give it a name (`Rosetta Inlet`) and pick the workspace to read.
3. Copy the key at once (it is shown only once) and paste it in the form.
4. Pick the **account region**: `us` unless your account keeps its data in the EU. A key is refused (401) by the other region's servers, so a refused key with the right key usually means the wrong region.

The key is kept in Studio's keystore. Customer.io's newer service accounts (`sa_live_` tokens exchanged for one-hour session tokens) are not supported yet.

## Settings

| Field | Default | Notes |
|---|---|---|
| App API key | required | Kept in Studio's keystore. |
| Account region | `us` | `us` (api.customer.io) or `eu` (api-eu.customer.io). |
| Start date | none | Read message deliveries and activities from this day on (YYYY-MM-DD). Empty for what Customer.io keeps: deliveries of the last 6 months, activities of at least the last 30 days. |
| Days per deliveries request | `30` | Deliveries are asked for this many days at a time (1 to 180; Customer.io answers at most 6 months a request). |
| Days read again | `3` | Each incremental sync also reads deliveries and activities from this many days before the saved cursor, so metrics (delivered, opened, clicked) that came in after the last sync are read again. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `campaigns` | `GET /v1/campaigns` | `id` | Full refresh |
| `campaign_actions` | `GET /v1/campaigns/{id}/actions` | `campaign_id`, `id` | Full refresh |
| `newsletters` | `GET /v1/newsletters` | `id` | Full refresh |
| `broadcasts` | `GET /v1/broadcasts` | `id` | Full refresh |
| `segments` | `GET /v1/segments` | `id` | Full refresh |
| `segment_members` | `GET /v1/segments/{id}/membership` | `segment_id`, `cio_id` | Full refresh |
| `transactional_messages` | `GET /v1/transactional` | `id` | Full refresh |
| `sender_identities` | `GET /v1/sender_identities` | `id` | Full refresh |
| `snippets` | `GET /v1/snippets` | `name` | Full refresh |
| `messages` | `GET /v1/messages` | `id` | Incremental on `created` |
| `activities` | `GET /v1/activities` | `id` | Incremental on `timestamp` |

- The stream names follow the API. In Customer.io's app, campaigns are now called **automations**, newsletters **sends** (one-time and repeatable), and broadcasts **API-triggered automations**.
- Lists that page answer a `next` token, sent back as `start`: campaign actions (10 a page), newsletters and sender identities (`limit=100`, oldest first with `sort=asc`), segment members (`limit=1000`), deliveries (`limit=1000`, Customer.io's most) and activities (`limit=100`, its most). Campaigns, broadcasts, segments, transactional messages and snippets come whole.
- **Segment members** are read for each segment (archived segments are not listed), one row per person, with Customer.io's `cio_id` and, when the person has them, the workspace's own `customer_id` and `email`. For a workspace with large segments this stream is big; leave it out in the connection's streams if it is not needed.
- **Messages** (deliveries) are asked for in time windows (`start_ts`/`end_ts`, Unix seconds) of **Days per deliveries request**, from the start date (or the saved cursor less **Days read again**) to now. Without a start date, the first sync reads the last 6 months, all Customer.io answers. `created` is when the delivery was made, not when it was sent; the metrics are a JSON object and also `sent_at`, `delivered_at`, `opened_at` and `clicked_at` columns. A metric that arrives more than **Days read again** after the delivery was made is not read again until a full refresh.
- **Activities** have no time filter, so they are read newest first, and the read stops at the first page that reaches back past the start (the saved cursor less **Days read again**, or the start date); older rows are not kept. Customer.io's reference does not say the order in which it lists activities; this source counts on newest first (as the activity log shows them). Customer.io keeps at least 30 days of activities.
- Times are Unix seconds in the API and timestamps with a time zone in the warehouse; tags, conditions, actions, metrics and activity data are JSON.
- Rate limits (HTTP 429, 10 requests a second) are waited out with the server's `Retry-After` and retried.
- Left out for now: people's attributes and profiles (the App API finds people only by search or by ID), objects and relationships, collections, metrics and link metrics, a newsletter's or broadcast's contents and translations, exports, subscription topics, reporting webhooks, files and audit logs.

## Tests

- `npm test`: the config has no problems, the region and host, Bearer sign-in, error texts, delivery windows and their Unix times, newest-first stops and start filtering for activities, row mapping, **Test source** (an EU key, the wrong region, a refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: an EU workspace with 4 campaigns and 40 actions, 230 newsletters, 3 broadcasts, 5 segments with 3,747 members, 4 transactional messages, 6 sender identities, 5 snippets, 2,400 deliveries over 100 days and 840 activities over 70 days, with paging and one 429) through the Inlet core into a DuckDB warehouse: check, the key refused by the wrong region, discover, a first sync (6,204 rows over 11 streams), new deliveries and activities, a delivery opened and clicked since, and an incremental sync (78 deliveries and 41 activities; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Customer.io's own App API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Customer.io account yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
