# Inlet source: Resend

Reads the sent emails, domains, audiences with their contacts, and broadcasts of a [Resend](https://resend.com) team into a warehouse, through Resend's REST API (`https://api.resend.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Resend's API documentation, in the shape it documents. This source has **not been run against a real Resend account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-resend-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Resend**, and fill in the form.

## Signing in

1. **API key**: in Resend, **API Keys → Create API key** with **Full access**; a sending-only key cannot list anything. It is sent as `Authorization: Bearer <key>`.

**Test source** lists your domains. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Resend, API Keys → Create API key with Full access (a sending-only key cannot list). It starts with re_. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `emails` | `id` |  | Emails sent through the API: recipients as JSON, the last delivery event (delivered, bounced and so on) |
| `domains` | `id` |  | Sending domains and whether they are verified |
| `audiences` | `id` |  |  |
| `contacts` | `id` |  | Contacts of each audience, with the audience's id |
| `broadcasts` | `id` |  | Broadcasts and when they were sent |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page, each page after the last id of the one before; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
