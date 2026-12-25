# Inlet source: HappyFox

Reads the tickets, contacts, staff, categories and statuses of a [HappyFox](https://www.happyfox.com) Help Desk account into a warehouse, through HappyFox's API 1.1 (`https://<your help desk>/api/1.1/json`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from HappyFox's API documentation, in the shape it documents. This source has **not been run against a real HappyFox account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-happyfox-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → HappyFox**, and fill in the form.

## Signing in

1. **Help desk address**: like `acme.happyfox.com` (`acme.happyfox.net` on the EU servers).
2. **API key** and **Auth code**: in HappyFox, **Manage → Integrations → API → Create**. They are sent as HTTP basic sign-in.

**Test source** lists the statuses (`GET /statuses/`). The auth code is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Help desk address | required | The address of your HappyFox help desk, like acme.happyfox.com (acme.happyfox.net on the EU servers). |
| API key | required | An API key: in HappyFox, Manage → Integrations → API → Create, then copy its API key. |
| Auth code | required | Kept in Studio's keystore. The auth code shown with the same API key. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `tickets` | `id` |  | Status, priority, category, assignee and contact from the ticket; tags and custom fields as JSON |
| `contacts` | `id` |  | HappyFox calls them users |
| `staff` | `id` |  |  |
| `categories` | `id` |  |  |
| `statuses` | `id` |  |  |

Tickets and contacts are read 50 a page until `page_info.end_index` reaches `page_info.count`. A ticket's message thread is only in the single ticket answer, so it is not read. HappyFox has no filter for what changed in this list, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
