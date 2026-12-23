# Inlet source: Outreach

An **Outreach** source for [Rosetta Inlet](../core): reads prospects, accounts, opportunities, sequences, sequence states, mailings, calls, tasks, users and stages of an Outreach org through the Outreach REST API v2 (`https://api.outreach.io/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-outreach-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Outreach**, and fill in the form.

## Signing in

Outreach's API takes OAuth 2 access tokens only, so the source needs an Outreach app and a refresh token:

1. In the Outreach developer portal (developers.outreach.io → **My apps**), make an app, turn on **API access (OAuth)**, add a redirect URI you control, and pick these read scopes: `accounts.read`, `calls.read`, `mailings.read`, `opportunities.read`, `prospects.read`, `sequences.read`, `sequenceStates.read`, `stages.read`, `tasks.read`, `users.read`. Outreach's scopes are not additive: `.write` does not give read access.
2. Have a user of your org open `https://api.outreach.io/oauth/authorize?client_id=<client ID>&redirect_uri=<redirect URI>&response_type=code&scope=<the scopes, separated by spaces>` and approve. Outreach sends the browser to the redirect URI with `?code=…`.
3. Exchange the code within a few minutes: `POST https://api.outreach.io/oauth/token` with the form fields `client_id`, `client_secret`, `redirect_uri`, `grant_type=authorization_code` and `code`. The answer has a `refresh_token`; paste it in the form with the client ID and secret.

The source reads what that user may see. Outreach gives a new refresh token with every new access token and asks apps to use only the newest one; the sign-in hook (`hooks.js`) keeps the newest one in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one. A refresh token that is not used for 14 days stops working, so sync at least every two weeks or authorize again. Access tokens last two hours and are reused until shortly before they run out (Outreach gives a user a new one at most once a minute). Grants from an app's development credentials expire weekly for users outside the app's own org.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | From your app in the Outreach developer portal (My apps → your app → API access). |
| Client secret | required | From the same page. Kept in Studio's keystore. |
| Refresh token | required | From authorizing the app (see above). Outreach replaces it on every use; the source keeps the newest one. Kept in Studio's keystore. |
| Redirect URI | none | Optional: sent with each token refresh. Leave empty unless Outreach refuses the refresh without it. |
| Start date | none | Records changed on or after this day (YYYY-MM-DD). Empty for all history. Sequences, users and stages are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `prospects` | `GET /prospects` | `id` | incremental on `updated_at` |
| `accounts` | `GET /accounts` | `id` | incremental on `updated_at` |
| `opportunities` | `GET /opportunities` | `id` | incremental on `updated_at` |
| `sequences` | `GET /sequences` | `id` | full refresh |
| `sequence_states` | `GET /sequenceStates` | `id` | incremental on `updated_at` |
| `mailings` | `GET /mailings` | `id` | incremental on `updated_at` |
| `calls` | `GET /calls` | `id` | incremental on `updated_at` |
| `tasks` | `GET /tasks` | `id` | incremental on `updated_at` |
| `users` | `GET /users` | `id` | full refresh |
| `stages` | `GET /stages` | `id` | full refresh |

- Each record's attributes become columns in snake_case (`firstName` → `first_name`), and each to-one relationship becomes an ID column (`account_id`, `owner_id`, `sequence_state_id` …). Tasks also have `subject_type` and `subject_id` (the prospect, account or opportunity a task is about). A call's `from` and `to` are `from_number` and `to_number`; a stage's `order` is `stage_order`. Lists (emails, phones, tags, NAICS codes) are JSON.
- Prospects, accounts and opportunities have a `custom_fields` JSON column with the custom fields (`custom1` to `custom150`) that have a value.
- Mailings include the subject and `body_text`, not the HTML body. Tasks leave out the compiled template HTML.
- Pages are read 1,000 records at a time with cursor paging (`page[size]`, the `links.next` link) and `count=false`, as Outreach recommends. Incremental streams ask for `filter[updatedAt]=<cursor>..inf&sort=updatedAt`; the range includes its start, so the newest record of the last sync comes again and is deduplicated by key. Sequences (whose counters change), users and stages are small and read in full.
- Outreach allows 10,000 requests an hour per user; rate limits (HTTP 429) are waited out and retried with the server's Retry-After.

## Tests

- `npm test`: the config has no problems, row mapping, the custom fields and token hooks, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Outreach's token endpoint (a new refresh token on every refresh, the old one refused afterwards) and 2,500 prospects (100 changed before the start date; three pages), 600 accounts, 300 opportunities, 25 sequences, 1,800 sequence states, 3,200 mailings, 900 calls, 1,400 tasks, 30 users and 8 stages, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (10,663 rows over 10 streams), new and changed data, and an incremental sync signed in with the kept refresh token only (the pasted one no longer works). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written by hand from Outreach's own developer docs, in the JSON:API shape they document; it was not captured from a real org.
- **Not tested against a real Outreach org yet**, and not yet run in the desktop app. A run with a real org may show fields or behaviour the recorded data does not (in particular the largest `page[size]` cursor paging takes, and whether the token endpoint wants the redirect URI on a refresh). See [TESTING.md](../../TESTING.md) to test it.
