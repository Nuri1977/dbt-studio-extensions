# Inlet source: Eventbrite

An **Eventbrite** source for [Rosetta Inlet](../core): reads organizations, events, venues, ticket classes, attendees, orders and categories of an Eventbrite account through the **Eventbrite API v3** (`https://www.eventbriteapi.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one template function in [hooks.js](hooks.js) that writes the `changed_since` time. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Eventbrite's API reference, in the shape it documents. This source has **not been run against a real Eventbrite account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-eventbrite-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Eventbrite**, and fill in the form.

## Signing in

1. In Eventbrite, **Account Settings → Developer Links → API Keys**, then **Create API key** (or open an existing one).
2. Copy the key's **Private token**. It is sent as `Authorization: Bearer <token>` and reads what your user can read in each of their organizations.

**Test source** asks for your user (`GET /users/me/`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Private token | required | Kept in Studio's keystore. |
| Organization IDs | none | Only these organizations (numbers, separated by commas). Empty for every organization your user belongs to. |
| Start date | none | Read attendees and orders changed on or after this day (YYYY-MM-DD). Empty for all. |
| Minutes to read again | `10` | Each incremental sync also reads attendees and orders changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `organizations` | `GET /users/me/organizations/` | `id` | Full refresh |
| `events` | `GET /organizations/{id}/events/` | `id` | Full refresh |
| `venues` | `GET /organizations/{id}/venues/` | `id` | Full refresh |
| `ticket_classes` | `GET /events/{id}/ticket_classes/` | `id` | Full refresh |
| `attendees` | `GET /organizations/{id}/attendees/` | `id` | Incremental on `changed` |
| `orders` | `GET /organizations/{id}/orders/` | `id` | Incremental on `changed` |
| `categories` | `GET /categories/` | `id` | Full refresh |

- **Paging**: every list sends back the `continuation` token of the last answer while `pagination.has_more_items` is true. Events are asked for with `status=all`, oldest first, 200 a page.
- **Attendees and orders** are asked for with `status=all` and `changed_since`, a UTC time in whole seconds (`2025-01-01T00:00:00Z`), from the saved cursor less **Minutes to read again**, or the start date.
- Money (`costs`, ticket `cost` and `fee`) comes in minor units; it is written in the currency's major unit (`1500` cents is `15.00`), with its currency. Events keep their start and end both in UTC and in the event's own local time and time zone. Attendee answers and barcodes are JSON.
- Times are timestamps with a time zone. Errors come as `{ error, error_description }`; HTTP 429 (`HIT_RATE_LIMIT`) is retried with a growing wait. Eventbrite limits a token's calls per hour and per day.
- Left out for now: event descriptions' full HTML, discounts, access codes, questions, check-in reports and payouts.

## Tests

- `npm test`: the config has no problems, sign-in and settings, the `changed_since` time, paging and incremental streams, money and nested fields, **Test source** (signed in, refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three organizations, two of them chosen, 155 events, 12 venues, 1,800 attendees and 900 orders, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (3,069 rows over 7 streams), new and changed data, and an incremental sync (9 attendees and 5 orders; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Eventbrite's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Eventbrite account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
