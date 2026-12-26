# Inlet source: Twenty

Reads the companies, people, opportunities, tasks and notes of a [Twenty](https://twenty.com) CRM workspace into a warehouse, through Twenty's REST API (`https://api.twenty.com/rest`, or your own server's).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Twenty's API documentation, in the shape it documents. This source has **not been run against a real Twenty account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-twenty-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Twenty**, and fill in the form.

## Signing in

1. **API key**: in Twenty, **Settings → APIs & Webhooks → Create API key**. It is sent as `Authorization: Bearer <key>`.
2. **Server address**: only for a self-hosted Twenty, such as `https://crm.example.com`.

**Test source** counts your companies. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Twenty, Settings → APIs & Webhooks → Create API key. It reads the whole workspace. |
| Server address | none | For a self-hosted Twenty, its address, such as https://crm.example.com. Empty: Twenty cloud. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `companies` | `id` |  | Domain and LinkedIn links as text, yearly revenue in micros with its currency, address as JSON |
| `people` | `id` |  | Name, first email and phone, job title and company |
| `opportunities` | `id` |  | Amount in micros with its currency, stage, close date |
| `tasks` | `id` |  | Title, body as Markdown, status, due date, assignee |
| `notes` | `id` |  | Title and body as Markdown |

Only the standard fields of each object are read; custom fields and custom objects are left out. Every stream is read whole on each sync, 60 records a page, each page after the cursor of the one before; deleted records are not listed.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
