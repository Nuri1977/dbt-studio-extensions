# Inlet source: Pendo

A **Pendo** source for [Rosetta Inlet](../core): reads pages, features, guides, track types, visitors, accounts, daily visitor activity and guide events of a [Pendo](https://www.pendo.io) subscription through Pendo's **API v1** (`https://app.pendo.io/api/v1`, or your region's host), including its aggregation endpoint.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)). It needs no code of its own and bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Pendo's API reference, in the shape it documents. This source has **not been run against a real Pendo subscription yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pendo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pendo**, and fill in the form.

## Signing in

Pendo takes an **integration key**, sent as the `x-pendo-integration-key` header.

1. In Pendo, as an admin, open **Settings → Integrations → Integration Keys → Add Integration Key**. A read-only key is enough.
2. Copy the key and paste it into the form, with the region you sign in at.

The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Region | `us` | us (app.pendo.io), us1, eu, jp or au. |
| Integration key | required | Kept in Studio's keystore. |
| Start date | none | Read visitor activity and guide events from this day on (YYYY-MM-DD). Empty reads the last 30 days. |
| Days per request | `7` | Activity and guide events are asked for this many days at a time. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `pages` | `GET /page` | `id` | Full refresh |
| `features` | `GET /feature` | `id` | Full refresh |
| `guides` | `GET /guide` | `id` | Full refresh |
| `track_types` | `GET /tracktype` | `id` | Full refresh |
| `visitors` | `POST /aggregation` (source `visitors`) | `visitor_id` | Full refresh |
| `accounts` | `POST /aggregation` (source `accounts`) | `account_id` | Full refresh |
| `visitor_activity` | `POST /aggregation` (source `events`, by day) | `visitor_id`, `account_id`, `app_id`, `day` | Incremental on `day` |
| `guide_events` | `POST /aggregation` (source `guideEvents`) | `guide_id`, `guide_step_id`, `visitor_id`, `type`, `browser_time` | Incremental on `browser_time` |

- **Visitor activity** is one row per visitor, account, app and day, with the number of events and minutes, as Pendo's `events` source gives it. It is asked for with a `dayRange` time series, a window of days at a time, from the start date to today. Each sync reads again from the day of the saved cursor, so a day that was still going on at the last sync gets its final numbers; append with dedup keeps one row per key.
- **Guide events** (seen, advanced, dismissed ...) are read the same way, keyed by guide, step, visitor, type and time.
- Visitors and accounts are read whole on every sync, with Pendo's `auto` metadata as columns and the `agent` (sent by your install snippet) and `custom` groups as JSON.
- Pendo counts days in the subscription's time zone; the source asks for days from midnight UTC, so with another time zone the first and last day of a window can be partial. A visitor without an account has an empty `account_id`.
- Multi-app subscriptions: the aggregations are sent without an app filter, so Pendo answers for its default app; other apps are not read yet.
- Rate limits (HTTP 429) are waited out and retried.
- Left out for now: page and feature events, track events, poll responses, NPS, reports and segments.

## Tests

- `npm test`: the config has no problems, regions, the integration key header, error texts, the `dayRange` windows and default start, row mapping, **Test source** (signed in, a refused key, an empty key, a wrong region), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 40 pages, 60 features, 12 guides, 5 track types, 300 visitors, 80 accounts, 45 days of activity and guide events, and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,667 rows over 8 streams), a new day of activity and guide events, and an incremental sync (41 activity rows and 10 guide events, the last day read again; the rest read whole). 14 tests. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Pendo's own API reference, in the shape it documents; it was not captured from a real subscription.
- **Not tested against a real Pendo subscription yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
