# Inlet source: Cal.com

A **Cal.com** source for [Rosetta Inlet](../core): reads the bookings, event types, schedules, teams and webhooks of a Cal.com account through the **Cal.com API v2** (`https://api.cal.com/v2`), on Cal.com or a self-hosted Cal.com.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Cal.com's API documentation, in the shape it documents. This source has **not been run against a real Cal.com account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-cal-com-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Cal.com**, and fill in the form.

## Signing in

1. **API key**: in Cal.com, **Settings → Developer → API keys**. It is sent as a Bearer token.
2. **API address**: empty for Cal.com; for a self-hosted Cal.com, the address of its API v2.

**Test source** reads your profile (`GET /v2/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Cal.com API key (it starts with cal_live_ or cal_): Settings → Developer → API keys. |
| API address | none | Empty for Cal.com (api.cal.com). A self-hosted Cal.com: the address of its API v2, such as https://cal-api.example.com. |
| Start date | none | Read bookings changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `bookings` | `id` | `updated_at` | Hosts, attendees, guests and booking answers as JSON |
| `event_types` | `id` |  | Locations and booking fields as JSON |
| `schedules` | `id` |  | Availability and overrides as JSON |
| `teams` | `id` |  |  |
| `webhooks` | `id` |  |  |

Each list sends the `cal-api-version` header Cal.com asks for (2024-08-13 for bookings, 2024-06-14 for event types, 2024-06-11 for schedules). Bookings are read 100 to a page, oldest change first. An incremental sync reads bookings changed since a day before the newest one it has read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
