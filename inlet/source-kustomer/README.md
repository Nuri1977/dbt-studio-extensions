# Inlet source: Kustomer

A **Kustomer** source for [Rosetta Inlet](../core): reads customers, conversations, messages, notes, companies, users, teams, queues and custom object types (klasses) of a [Kustomer](https://www.kustomer.com) organization through Kustomer's **REST API v1** (`https://<organization>.api.kustomerapp.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it needs no hooks. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Kustomer's API reference, in the shape it documents. This source has **not been run against a real Kustomer account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-kustomer-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Kustomer**, and fill in the form.

## Signing in

Kustomer takes an **API key**, sent as a bearer token (`Authorization: Bearer <key>`).

1. In Kustomer, open **Settings → Security → API Keys** and **Add API Key**.
2. Give it a name (`Rosetta Inlet`) and the read roles the streams need: customers, conversations, messages, notes, companies, users, teams, queues and klasses (`org.permission.<object>.read`, or the older `org.user.<object>.read`), and `org.user.search.read` for search. Copy the key.
3. Paste it into the form, with your **organization name**: the first part of the address you sign in at (`acme` in `acme.kustomerapp.com`). A whole address works too.

Requests go to `<organization>.api.kustomerapp.com`, which sends them to your organization's region (US, EU or India), so there is no region to pick. A key that lacks a role is refused with the roles that would work, and the sync says which. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization | required | The first part of your Kustomer address (`acme` in `acme.kustomerapp.com`). |
| API key | required | From Settings → Security → API Keys. Kept in Studio's keystore. |
| Start date | none | Read customers, conversations and messages changed on or after this day (YYYY-MM-DD). Empty for all customers (from 2015), and for conversations and messages of the last two years. |
| Days per window | `30` | Customers, conversations and messages are read in windows of this many days, because Kustomer returns at most 10,000 records for one list or search. |
| Minutes to read again | `10` | Each incremental sync also reads records changed this many minutes before the saved cursor, because Kustomer's search index can take a moment to show a change. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `customers` | `GET /customers` | `id` | Incremental on `updated_at` |
| `conversations` | `POST /customers/search` (`queryContext: conversation`) | `id` | Incremental on `updated_at` |
| `messages` | `POST /customers/search` (`queryContext: message`) | `id` | Incremental on `updated_at` |
| `notes` | `GET /notes` | `id` | Full refresh |
| `companies` | `GET /companies` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |
| `teams` | `GET /teams` | `id` | Full refresh |
| `queues` | `GET /routing/queues` | `id` | Full refresh |
| `klasses` | `GET /klasses` | `id` | Full refresh |

- **Customers** are asked for one window at a time with Kustomer's filter, `filter={"updatedAt":{"gte":<window start>,"lt":<window end>}}`, oldest change first (`sort=updatedAt`), 500 to a page (`page=1, 2, ...`) until the last page.
- **Conversations** and **messages** come from Kustomer's search, which is the only place they can be filtered on when they changed: each window sends `conversation_updated_at` (or `message_updated_at`) `gte` the window start and `lt` its end, 500 to a page. Search reaches back **two years**: older conversations and messages are not read (Kustomer keeps them in its archive search). Machine users may make 100 search requests a minute; the source waits and tries again when Kustomer says to slow down.
- Windows run from the start date (or the saved cursor less **Minutes to read again**) to the time the sync started. Kustomer returns at most the first 10,000 records of one list or search; a window with more stops the sync with Kustomer's error and a note to set fewer **Days per window**, rather than leaving records out.
- Notes, companies, users, teams, queues and klasses are read whole on every sync, following each answer's `links.next`.
- Records are JSON:API objects; their `attributes` become columns, and the IDs in `relationships` become `customer_id`, `conversation_id`, `company_id` and `created_by`. Lists (emails, phones, channels, tags, assigned users and teams) and custom attributes are JSON columns. Times are timestamps with a time zone.
- Rate limits (HTTP 429) are waited out and retried, doubling the wait each time, as Kustomer asks.
- Left out for now: the records of each custom object type (KObjects), message attachments, conversation times, work sessions, shortcuts, workflows and the audit log.

## Tests

- `npm test`: the config has no problems, bearer sign-in on the organization host, the organization name taken from an address, error texts (a missing role, a window past 10,000 records), the customers filter and order, the search bodies, page-number paging and its stop, `links.next` for whole lists, row mapping, **Test source** (signed in, a refused key, an empty key, no organization), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,340 customers, 925 conversations, 1,850 messages, 230 notes, 120 companies, 14 users, 4 teams, 5 queues and 3 klasses, with page paging, the 10,000-record window, search contexts and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,376 rows over 9 streams), a new and a changed customer, a new and a closed conversation, new messages, a new note and user, and an incremental sync (10 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)). 18 tests pass.
- The recorded data was written from Kustomer's own API reference (REST API v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Kustomer account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
