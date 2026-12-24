# Inlet source: Apollo

An **Apollo.io** source for [Rosetta Inlet](../core): reads contacts, accounts, deals, sequences, tasks, users, email accounts, lists, contact, account and deal stages and, if you choose, calls of an [Apollo](https://www.apollo.io) team through Apollo's **REST API** (`https://api.apollo.io/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)). It needs no code of its own and bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Apollo's API reference, in the shape it documents. This source has **not been run against a real Apollo account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-apollo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Apollo**, and fill in the form.

## Signing in

Apollo takes an **API key**, sent as the `x-api-key` header.

1. In Apollo, open **Settings → Integrations → API Keys → Create new key**.
2. Give it the endpoints this source reads (the searches for contacts, accounts, deals, sequences, tasks and users, the email accounts, labels and stages lists, and `users/api_profile` for **Test source**), or make it a **master key**. Searching calls needs a master key.
3. Paste it into the form. It is kept in Studio's keystore.

Some endpoints need a paid Apollo plan.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From Settings → Integrations → API Keys. Kept in Studio's keystore. |
| Start date | none | Read contacts changed, and calls made, on or after this day (YYYY-MM-DD). Empty for all history. |
| Hours to read again | `24` | Each incremental sync also reads contacts changed this many hours before the saved cursor, because Apollo's search can take a moment to show a change. |
| Read calls | off | Also read the team's phone calls (needs a master key). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `contacts` | `POST /contacts/search` | `id` | Incremental on `updated_at` (read newest first) |
| `accounts` | `POST /accounts/search` | `id` | Full refresh |
| `deals` | `GET /opportunities/search` | `id` | Full refresh |
| `sequences` | `POST /emailer_campaigns/search` | `id` | Full refresh |
| `tasks` | `POST /tasks/search` | `id` | Full refresh |
| `calls` | `GET /phone_calls/search` | `id` | Incremental on `start_time` (only with **Read calls**) |
| `users` | `GET /users/search` | `id` | Full refresh |
| `email_accounts` | `GET /email_accounts` | `id` | Full refresh |
| `lists` | `GET /labels` | `id` | Full refresh |
| `contact_stages` | `GET /contact_stages` | `id` | Full refresh |
| `account_stages` | `GET /account_stages` | `id` | Full refresh |
| `deal_stages` | `GET /opportunity_stages` | `id` | Full refresh |

- Searches are read 100 to a page (`page=1, 2, ...`) until the last page that `pagination` reports.
- **Contacts** are searched most recently changed first, so reading stops at the first page that reaches back past the start (the saved cursor less **Hours to read again**, or the start date); older contacts on that page are not kept.
- **Calls** are asked for from the start day (`date_range[min]`).
- Apollo's search shows at most 50,000 records (deals 10,000); a team with more accounts, deals or tasks gets only the first ones on each full refresh.
- Apollo's people and company enrichment and its database search are not read: they spend credits.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, header sign-in, error texts, search bodies and paging, the newest-first stop for contacts, row mapping, **Test source** (signed in, a refused key, a key without the endpoint), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (955 rows over 12 streams), new and changed records, and an incremental sync (7 contacts and 4 calls in the incremental streams; the rest read whole). 18 tests. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Apollo's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Apollo account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
