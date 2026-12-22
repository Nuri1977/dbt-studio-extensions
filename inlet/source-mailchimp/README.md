# Inlet source: Mailchimp

A **Mailchimp** source for [Rosetta Inlet](../core): reads audiences (lists), their members, campaigns, campaign reports and automations through Mailchimp's Marketing API (`https://<dc>.api.mailchimp.com/3.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mailchimp-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mailchimp**, and fill in the form.

## Signing in

An API key (Profile → **Extras** → **API keys**). The data center is read from the end of the key (`-us21`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Profile → Extras → API keys → Create A Key. It ends with your data center, like -us21. Kept in Studio's keystore. |
| Start date | none | Members changed, campaigns created and reports sent on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `lists` | `GET /lists` | `id` | full refresh |
| `list_members` | `GET /lists/{list_id}/members` | `list_id, id` | `last_changed` |
| `campaigns` | `GET /campaigns` | `id` | `create_time` |
| `reports` | `GET /reports` | `id` | `send_time` |
| `automations` | `GET /automations` | `id` | full refresh |

- `list_members` reads the members of every audience, by `since_last_changed`; its key is the audience and the member id (Mailchimp's hash of the email address).
- Campaigns are read by creation time and reports by send time. A campaign's later changes and a report's growing opens and clicks come in on a full refresh, which is the simple choice for those two small tables.
- Pages of 1,000 records, Mailchimp's largest.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 audiences with 1,590 members, 85 campaigns (71 sent, so 71 reports) and 4 automations, served with `count`, `offset`, the date filters and sorting, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,753 rows over 5 streams), new and changed data, and an incremental sync (21 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Mailchimp's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Mailchimp account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
