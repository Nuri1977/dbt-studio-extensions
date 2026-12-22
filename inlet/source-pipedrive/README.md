# Inlet source: Pipedrive

A **Pipedrive** source for [Rosetta Inlet](../core): reads deals, persons, organizations, activities, products, pipelines and stages through Pipedrive's API v2, and users through API v1 (`https://<company>.pipedrive.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pipedrive-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pipedrive**, and fill in the form.

## Signing in

Your API token (your name → **Personal preferences** → **API**), sent in the `x-api-token` header. The sync reads what that user can see. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Company domain | required | The first part of your Pipedrive address: rosetta for rosetta.pipedrive.com. |
| API token | required | Your name → Personal preferences → API. The data you can see in Pipedrive is the data that is read. Kept in Studio's keystore. |
| Start date | none | Deals, persons, organizations and activities changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `deals` | `GET /api/v2/deals` | `id` | `update_time` |
| `persons` | `GET /api/v2/persons` | `id` | `update_time` |
| `organizations` | `GET /api/v2/organizations` | `id` | `update_time` |
| `activities` | `GET /api/v2/activities` | `id` | `update_time` |
| `products` | `GET /api/v2/products` | `id` | full refresh |
| `pipelines` | `GET /api/v2/pipelines` | `id` | full refresh |
| `stages` | `GET /api/v2/stages` | `id` | full refresh |
| `users` | `GET /api/v1/users` | `id` | full refresh |

- Deals, persons, organizations and activities are read by `updated_since`, oldest change first, 500 to a page. Deleted deals are read too (`status=open,won,lost,deleted`), with `is_deleted`.
- `custom_fields` is JSON keyed by Pipedrive's field keys (the long hex names); Pipedrive's field endpoints give their names.
- Users come from API v1 (`/api/v1/users`), which has no v2 version yet.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 900 deals, 600 persons, 200 organizations, 1,200 activities, 60 products, 2 pipelines, 9 stages and 7 users, served with `cursor`, `limit`, `updated_since` and `sort_by`, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,978 rows over 8 streams), new and changed data, and an incremental sync (97 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Pipedrive's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Pipedrive account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
