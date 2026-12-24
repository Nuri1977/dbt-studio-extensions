# Inlet source: Mailjet

A **Mailjet** source for [Rosetta Inlet](../core): reads the messages, campaigns, contacts, contact lists and senders of a Mailjet account through the **Mailjet Email API v3 (`https://api.mailjet.com/v3/REST`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Mailjet's API reference, in the shape it documents. This source has **not been run against a real Mailjet account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mailjet-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mailjet**, and fill in the form.

## Signing in

In Mailjet, open **Account settings → REST API → API key management** and copy the API key and its secret key. They are sent with HTTP basic sign-in. Accounts on Mailjet's US infrastructure pick the `api.us.mailjet.com` host. **Test source** reads the account's profile (`GET /myprofile`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | The account's API key. |
| Secret key | required | The secret key that goes with it. |
| API host | `api.mailjet.com` | `api.us.mailjet.com` for accounts on Mailjet's US infrastructure. |
| Start date | none | Read messages that arrived on or after this day (YYYY-MM-DD) on the first sync. Empty for every message Mailjet still keeps. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `messages` | `GET /message` | `id` | Incremental on `arrived_at` |
| `campaigns` | `GET /campaign` | `id` | Full refresh |
| `contacts` | `GET /contact` | `id` | Full refresh |
| `contact_lists` | `GET /contactslist` | `id` | Full refresh |
| `senders` | `GET /sender` | `id` | Full refresh |

- Every resource answers `{ Count, Data, Total }` and is read 1,000 at a time with `Limit` and `Offset`. Mailjet's PascalCase fields become snake_case columns (`ArrivedAt` → `arrived_at`).
- Messages are asked from `FromTS` (the start date, or the saved `arrived_at`, in Unix seconds), sorted by `ArrivedAt`, with their subjects.
- Left out for now: message events (opens, clicks, bounces) and statistics, contact properties, templates and the Send API.

## Tests

- `npm test`: the config has no problems, sign-in and hosts, `FromTS`, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,608 rows over 5 streams, with one rate limit answer), new data, and an incremental sync (1,312 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Mailjet's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Mailjet account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
