# Inlet source: Mailgun

A **Mailgun** source for [Rosetta Inlet](../core): reads the sending domains, events, bounces, unsubscribes, complaints and mailing lists of a Mailgun account through the **Mailgun API** (`https://api.mailgun.net`, or `https://api.eu.mailgun.net` for EU accounts).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Mailgun's API documentation, in the shape it documents. This source has **not been run against a real Mailgun account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mailgun-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mailgun**, and fill in the form.

## Signing in

1. In Mailgun, open **Account settings → API security** and copy (or make) a **private API key**. A domain sending key cannot list domains or read events.
2. Pick the **region** your account lives in: `us` or `eu`.

The key is sent with HTTP Basic (user `api`). **Test source** lists your domains (`GET /v4/domains`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Region | `us` | `us` or `eu`. |
| Domains | none | Only these sending domains (names separated by commas). Empty for every domain. |
| Start date | none | Read events from this day. Empty for the last 30 days; Mailgun keeps events for a few days to a month, depending on the plan. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `domains` | `id` | | Sending domains, filtered by **Domains** |
| `events` | `id` | `timestamp` | Accepted, delivered, failed, opened, clicked, unsubscribed and complained events of each domain, oldest first; each sync reads the last 30 minutes again, since Mailgun can add events a little late |
| `bounces` | `domain`, `address` | | Bounce suppressions of each domain |
| `unsubscribes` | `domain`, `address` | | Unsubscribe suppressions of each domain |
| `complaints` | `domain`, `address` | | Spam complaint suppressions of each domain |
| `mailing_lists` | `address` | | Mailing lists of the account |

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
