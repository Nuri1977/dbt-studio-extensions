# Inlet source: Re:amaze

Reads the conversations, messages, contacts, staff and channels of a [Re:amaze](https://www.reamaze.com) brand into a warehouse, through Re:amaze's API v1 (`https://<brand>.reamaze.io/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Re:amaze's API documentation, in the shape it documents. This source has **not been run against a real Re:amaze account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-reamaze-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Re:amaze**, and fill in the form.

## Signing in

1. **Brand**: the first part of your Re:amaze address, `acme` for `acme.reamaze.com`.
2. **Login email** and **API token**: in Re:amaze, **Settings → Developer → API Token → Generate new token**. They are sent as HTTP basic sign-in.

**Test source** lists the channels (`GET /channels`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Brand | required | The brand part of your Re:amaze address: acme for acme.reamaze.com. |
| Login email | required | The email you sign in to Re:amaze with. |
| API token | required | Kept in Studio's keystore. Your API token: in Re:amaze, Settings → Developer → API Token → Generate new token. |
| Start date | none | Read conversations and messages from this day (YYYY-MM-DD). Empty for the last year. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `conversations` | `slug` | `updated_at` | Read since the last sync (start_date, sorted by change) |
| `messages` | `id` | `created_at` | Read since the last sync |
| `contacts` | `id` |  | Notes and data as JSON |
| `staff` | `email` |  |  |
| `channels` | `slug` |  |  |

Lists are read 30 a page, as Re:amaze gives them. Conversations (all of them, not only open ones) and messages are read from the start date, then from an hour before the last one read. Contacts, staff and channels are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
