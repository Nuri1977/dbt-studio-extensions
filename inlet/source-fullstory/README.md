# Inlet source: FullStory

A **FullStory** source for [Rosetta Inlet](../core): reads the segments, users and identified users' sessions (with links to replay them) of a FullStory org through the **FullStory Server API (`https://api.fullstory.com`, or `api.eu1.fullstory.com` for EU orgs)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from FullStory's API reference, in the shape it documents. This source has **not been run against a real FullStory org yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-fullstory-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → FullStory**, and fill in the form.

## Signing in

In FullStory, open **Settings → API Keys** and make a key with the **Standard** or **Admin** permission. It is sent as the `Authorization` header in the form FullStory documents, `Basic` followed by the key. Pick the **eu** region for orgs at app.eu1.fullstory.com. **Test source** lists one segment (`GET /segments/v1`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A FullStory API key with the Standard or Admin permission. |
| Region | `us` | `eu` for app.eu1.fullstory.com orgs. |
| Read sessions | on | Also read each identified user's recent sessions (one request per user). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `segments` | `GET /segments/v1` | `id` | Full refresh |
| `users` | `GET /v2/users` | `id` | Full refresh |
| `sessions` | `GET /sessions/v2?uid=…` | `session_id` | Full refresh |

- Segments and users are paged by the token each answer gives. Sessions are read for each user your site identified (one with a `uid`), the 20 most recent each, with a link (`fs_url`) that replays the session in FullStory.
- Every stream is read whole on each sync; FullStory's lists have no "changed since" filter.
- Left out for now: events and page views (FullStory sends those through its data export, not these endpoints), segment exports and custom event definitions.

## Tests

- `npm test`: the config has no problems, sign-in and regions, the sessions switch and slices, paging, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (313 rows over 3 streams, with one rate limit answer), new data, and a second sync (319 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from FullStory's own API reference, in the shape it documents; it was not captured from a real org.
- **Not tested against a real FullStory org yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
