# Inlet source: Twilio

A **Twilio** source for [Rosetta Inlet](../core): reads messages, calls, recordings, phone numbers and daily usage of a Twilio account through Twilio's REST API (`https://api.twilio.com/2010-04-01`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-twilio-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Twilio**, and fill in the form.

## Signing in

The **Account SID** and either the account's **Auth Token** or an API key (Account → **API keys & tokens**: its SID, starting with `SK`, and its secret), sent as Basic auth. An API key is better: it can be revoked without changing the Auth Token. The token or secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account SID | required | Starts with AC; on the Twilio Console's home page. |
| API key SID | none | Optional: an API key (starts with SK) made under Account → API keys & tokens. Empty to sign in with the account's Auth Token. |
| Auth Token or API key secret | required | The account's Auth Token (Console home page), or the secret of the API key above. Kept in Studio's keystore. |
| Start date | none | Messages, calls and recordings from this day on, and usage from this day (YYYY-MM-DD). Empty for all history (usage: the last 90 days). |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `messages` | `GET /Accounts/{AccountSid}/Messages.json` | `sid` | `date_sent` |
| `calls` | `GET /Accounts/{AccountSid}/Calls.json` | `sid` | `start_time` |
| `recordings` | `GET /Accounts/{AccountSid}/Recordings.json` | `sid` | `date_created` |
| `incoming_phone_numbers` | `GET /Accounts/{AccountSid}/IncomingPhoneNumbers.json` | `sid` | full refresh |
| `usage_records` | `GET /Accounts/{AccountSid}/Usage/Records/Daily.json` | `category, start_date` | `start_date` |

- Messages, calls and recordings are read newest first, 1,000 to a page with `next_page_uri`, and incremental by `date_sent`, `start_time` and `date_created`. Twilio's filters (`DateSent>=` and the like) are by day, so an incremental sync reads the last day again; the key (`sid`) keeps the rows single.
- Usage records are daily, one row per category and day, incremental by `start_date` with two days read again (Twilio can still change the last days' figures). With no start date the first sync reads the last 90 days.
- Twilio gives prices as text and dates in RFC 2822; they are stored as numbers and UTC timestamps. Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2,600 messages (three pages), 700 calls, 150 recordings, 4 phone numbers and 61 days of usage in 5 categories, over the last 60 days, and one 429; the test signs in with an API key and checks a refused Auth Token) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,759 rows over 5 streams), new and changed data, and an incremental sync (the new messages and calls, the last day again, and three days of usage). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Twilio's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Twilio account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
