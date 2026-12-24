# Inlet source: Zoho Desk

A **Zoho Desk** source for [Rosetta Inlet](../core): reads tickets, contacts, accounts, agents, departments, products and tasks of a [Zoho Desk](https://www.zoho.com/desk/) organization through Zoho Desk's **API v1** (`https://desk.zoho.<data center>/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for Zoho's sign-in: Zoho answers a refused refresh token with HTTP 200 and an error, and wants the access token in a `Zoho-oauthtoken` header, so a sign-in hook gets the token, keeps it for its hour, and reports a refusal clearly. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Zoho Desk's API reference, in the shape it documents. This source has **not been run against a real Zoho Desk organization yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zoho-desk-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zoho Desk**, and fill in the form.

## Signing in

Zoho Desk takes an OAuth access token, which the source gets from a **Self Client**'s refresh token:

1. Open the Zoho API Console of your data center (`api-console.zoho.com`, `.eu`, `.in` ...), **Add Client → Self Client**, and copy the client ID and secret.
2. On the Self Client's **Generate Code** tab, enter the scopes `Desk.tickets.READ,Desk.contacts.READ,Desk.basic.READ,Desk.settings.READ,Desk.products.READ,Desk.activities.READ,Desk.search.READ` and make a grant code.
3. Exchange the code for a refresh token at `https://accounts.zoho.<data center>/oauth/v2/token` (`grant_type=authorization_code`), as Zoho's guide shows.
4. Find your organization ID in Zoho Desk under **Setup → Developer Space → API**.
5. Paste the data center, organization ID, client ID, secret and refresh token into the form.

The refresh token reads what the agent who made it can see. The secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Data center | `us` | us, eu, uk, in, au, jp, ca, sa or cn: the end of the address you sign in at. |
| Organization ID | required | Setup → Developer Space → API. Sent as the `orgId` header. |
| Client ID, Client secret, Refresh token | required | From your Self Client. |
| Start date | none | Read tickets changed on or after this day (YYYY-MM-DD). Empty reads tickets changed since 2010. |
| Days per search | `30` | Tickets are searched this many days of changes at a time. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `tickets` | `GET /tickets/search` | `id` | Incremental on `modified_time` |
| `contacts` | `GET /contacts` | `id` | Full refresh |
| `accounts` | `GET /accounts` | `id` | Full refresh |
| `agents` | `GET /agents` | `id` | Full refresh |
| `departments` | `GET /departments` | `id` | Full refresh |
| `products` | `GET /products` | `id` | Full refresh |
| `tasks` | `GET /tasks` | `id` | Full refresh |

- **Tickets** are searched one window of changes at a time (`modifiedTimeRange=<from>,<to>`, oldest change first, 100 to a page), from the saved cursor (or the start date) to the time the sync started; the cursor is saved after each window, so a long first sync can stop and go on. The newest ticket of the last sync is read again, because both ends of the range count. Ticket custom fields are a JSON object in `custom_fields`.
- The other lists are read 100 to a page (`from=0, 100, ...`) until a short or empty page (Zoho Desk answers HTTP 204 past the end).
- Rate limits (HTTP 429) are waited out and retried. The access token is kept for its hour, since Zoho limits how often a refresh token may be used.
- Left out for now: ticket threads, comments, attachments and time entries, calls and events, contracts, teams and the ticket history.

## Tests

- `npm test`: the config has no problems, data centers, error texts, the ticket search windows and list paging, the sign-in hook (a `Zoho-oauthtoken` header, the token reused, a refusal answered with HTTP 200), **Test source** (signed in, a wrong and a malformed organization ID), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 330 tickets, 250 contacts, 120 accounts, 14 agents, 3 departments, 25 products and 140 tasks, with `from`/`limit` paging, HTTP 204 past the end and one 429) through the Inlet core into a DuckDB warehouse: check, refused refresh token, discover, a first sync (842 rows over 7 streams), new and changed tickets, a new contact and agent, and an incremental sync (6 tickets; the rest read whole). 14 tests. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Zoho Desk's own API reference, in the shape it documents; it was not captured from a real organization.
- **Not tested against a real Zoho Desk organization yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
