# Inlet source: Klaviyo

A **Klaviyo** source for [Rosetta Inlet](../core): reads profiles, events, lists, segments, campaigns, flows and metrics through Klaviyo's API (`https://a.klaviyo.com/api`, revision `2026-10-15`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-klaviyo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Klaviyo**, and fill in the form.

## Signing in

A private API key (Settings → **API keys** → **Create Private API Key**) with read access to Accounts, Campaigns, Events, Flows, Lists, Metrics, Profiles and Segments. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Private API key | required | Settings → API keys → Create Private API Key, with read access to Accounts, Campaigns, Events, Flows, Lists, Metrics, Profiles and Segments. It starts with pk_. Kept in Studio's keystore. |
| Start date | none | Profiles changed and events that happened on or after this day (YYYY-MM-DD). Empty for all of them. |
| API revision | `2026-10-15` | Sent as the revision header. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `profiles` | `GET /profiles` | `id` | `updated` |
| `events` | `GET /events` | `id` | `datetime` |
| `lists` | `GET /lists` | `id` | full refresh |
| `segments` | `GET /segments` | `id` | full refresh |
| `campaigns` | `GET /campaigns` | `id` | full refresh |
| `flows` | `GET /flows` | `id` | full refresh |
| `metrics` | `GET /metrics` | `id` | full refresh |

- Profiles are read by `updated` and events by `datetime`, oldest first, from a second before the saved cursor (Klaviyo's `greater-than` is strict).
- An event row has its `metric_id` and `profile_id`; join `metrics` for the event's name.
- Revision 2026-10-15 moved campaigns to channel-free containers with audiences; the `campaigns` stream reads that shape and needs no channel filter.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 800 profiles, 1,500 events, 14 lists, 6 segments, 30 campaigns, 9 flows and 20 metrics, served as JSON:API with `links.next`, the filters and sorts, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,379 rows over 7 streams), new and changed data, and an incremental sync (99 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Klaviyo's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Klaviyo account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
