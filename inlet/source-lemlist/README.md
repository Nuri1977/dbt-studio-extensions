# Inlet source: lemlist

A **lemlist** source for [Rosetta Inlet](../core): reads the campaigns, activities (emails sent, opened, clicked, replied, bounced, LinkedIn steps ...) and unsubscribes of a lemlist team through the **lemlist API (`https://api.lemlist.com/api`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from lemlist's API reference, in the shape it documents. This source has **not been run against a real lemlist team yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lemlist-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → lemlist**, and fill in the form.

## Signing in

In lemlist, open **Settings → Integrations → API** and copy the API key. It is sent with HTTP basic sign-in, an empty user name and the key as the password. **Test source** reads the team (`GET /team`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | The team's API key. |
| Start date | none | Read activities from this day (YYYY-MM-DD) on the first sync. Empty for every activity. Campaigns and unsubscribes are always read whole. |
| Campaign ID | none | Only read the activities of this campaign (`cam_...`). Empty for every campaign. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `campaigns` | `GET /campaigns?version=v2` | `_id` | Full refresh |
| `activities` | `GET /activities` | `_id` | Incremental on `created_at` |
| `unsubscribes` | `GET /unsubscribes` | `_id` | Full refresh |

- Every list is read 100 at a time with `limit` and `offset`. Activities come newest first, so a sync stops at the first page that ends before the start date or the saved `created_at`, and drops the older ones on that page.
- Left out for now: leads of each campaign, schedules, senders and the team's credits.

## Tests

- `npm test`: the config has no problems, sign-in, the stop and filter on activities, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (797 rows over 3 streams, with one rate limit answer), new data, and an incremental sync (46 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from lemlist's own API reference, in the shape it documents; it was not captured from a real team.
- **Not tested against a real lemlist team yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
