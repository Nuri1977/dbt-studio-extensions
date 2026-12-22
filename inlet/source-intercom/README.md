# Inlet source: Intercom

An **Intercom** source for [Rosetta Inlet](../core): reads contacts, companies, conversations, admins, teams and tags through Intercom's REST API (`https://api.intercom.io`, or the EU or Australian host; version `2.19`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-intercom-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Intercom**, and fill in the form.

## Signing in

The access token of an app in your workspace (Developer Hub → your app → **Authentication**), with permission to read users and companies, conversations, admins and tags. Pick the region your workspace is hosted in. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | The access token of an app in your workspace (Developer Hub → your app → Authentication), with permission to read users, companies, conversations, admins and tags. Kept in Studio's keystore. |
| Region | `us` | Where your workspace is hosted. |
| Start date | none | Contacts and conversations changed on or after this day (YYYY-MM-DD). Empty for all of them. |
| API version | `2.19` | Sent as Intercom-Version. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `admins` | `GET /admins` | `id` | full refresh |
| `teams` | `GET /teams` | `id` | full refresh |
| `tags` | `GET /tags` | `id` | full refresh |
| `companies` | `GET /companies/scroll` | `id` | full refresh |
| `contacts` | `POST /contacts/search` | `id` | `updated_at` |
| `conversations` | `POST /conversations/search` | `id` | `updated_at` |

- Contacts and conversations come from Intercom's searches on `updated_at`, oldest change first, starting a second before the saved cursor (the search is strictly "after"). The search takes its query and cursor in the request body, so a small hook (`hooks.js`) builds it.
- Companies are read with the companies scroll, which has no time filter: full refresh. Intercom allows one scroll at a time per workspace.
- Times are Intercom's seconds since 1970, written as timestamps. `tags`, `companies` and `contacts` columns are JSON lists of ids or names.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 8 admins, 3 teams, 12 tags, 180 companies, 700 contacts and 420 conversations, served by lists, the companies scroll and searches with the cursor in the body, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,323 rows over 6 streams), new and changed data, and an incremental sync (220 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Intercom's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Intercom account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
