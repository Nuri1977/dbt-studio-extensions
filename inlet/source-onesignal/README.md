# Inlet source: OneSignal

A **OneSignal** source for [Rosetta Inlet](../core): reads the notifications (with their delivery, click and failure counts), templates and segments of a OneSignal app through the **OneSignal REST API (`https://api.onesignal.com`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from OneSignal's API reference, in the shape it documents. This source has **not been run against a real OneSignal app yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-onesignal-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → OneSignal**, and fill in the form.

## Signing in

In OneSignal, open the app's **Settings → Keys & IDs**, copy the **App ID**, and make or copy an **App API key** (REST API key). The key is sent as the `Authorization` header, as `Key …` for `os_v2_` keys and `Basic …` for older ones. **Test source** asks for the app's newest notification (`GET /notifications`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| App ID | required | The app's ID, a UUID. |
| App API key | required | An App API key of that app. |
| Start date | none | Read notifications queued on or after this day (YYYY-MM-DD) on the first sync. Empty for every notification OneSignal still lists. Templates and segments are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `notifications` | `GET /notifications?app_id=…` | `id` | Incremental on `queued_at` |
| `templates` | `GET /templates?app_id=…` | `id` | Full refresh |
| `segments` | `GET /apps/{app_id}/segments` | `id` | Full refresh |

- Notifications come newest first, 50 at a time, so a sync stops at the first page that ends before the start date or the saved `queued_at`, and drops the older ones on that page. Their counts (`successful`, `failed`, `converted` ...) are as they stood when read; a full refresh reads them again.
- The English heading and content get their own columns; every language is kept in `headings` and `contents`.
- Left out for now: users and subscriptions, outcomes, and CSV exports.

## Tests

- `npm test`: the config has no problems, sign-in schemes, the stop on notifications, row mapping, **Test source** (signed in, refused credentials, a wrong app ID) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (348 rows over 3 streams, with one rate limit answer), new data, and an incremental sync (73 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from OneSignal's own API reference, in the shape it documents; it was not captured from a real app.
- **Not tested against a real OneSignal app yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
