# Inlet source: Freshdesk

A **Freshdesk** source for [Rosetta Inlet](../core): reads tickets, contacts, companies, agents, groups and satisfaction ratings through the Freshdesk API v2 (`https://<domain>.freshdesk.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshdesk-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Freshdesk**, and fill in the form.

## Signing in

Your API key (your profile picture → **Profile settings** → **View API key**), sent as the user name of basic auth. The agent should see all tickets. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Domain | required | The first part of your Freshdesk address: rosetta for rosetta.freshdesk.com. |
| API key | required | Your profile picture → Profile settings → View API key. The agent needs to see all tickets. Kept in Studio's keystore. |
| Start date | none | Tickets, contacts and ratings changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `tickets` | `GET /tickets` | `id` | `updated_at` |
| `contacts` | `GET /contacts` | `id` | `updated_at` |
| `companies` | `GET /companies` | `id` | full refresh |
| `agents` | `GET /agents` | `id` | full refresh |
| `groups` | `GET /groups` | `id` | full refresh |
| `satisfaction_ratings` | `GET /surveys/satisfaction_ratings` | `id` | `created_at` |

- Tickets are read by `updated_since`, oldest change first, with their `stats` (first response, resolution and close times). Freshdesk returns only the last 30 days when no date is sent, so the connector always sends one (1 January 2000 when there is no start date).
- Freshdesk lists stop at page 300 (30,000 records for one read). A first sync of more tickets changed since the start date stops there; set a later start date, then move it back.
- `status`, `priority` and `source` are Freshdesk's numbers (status 2 open, 3 pending, 4 resolved, 5 closed).
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 650 tickets, 300 contacts, 45 companies, 12 agents, 5 groups and 120 ratings, served with page, per_page and a Link header, the date filters (and the 30-day default when none is sent), and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,132 rows over 6 streams), new and changed data, and an incremental sync (85 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Freshdesk's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Freshdesk account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
