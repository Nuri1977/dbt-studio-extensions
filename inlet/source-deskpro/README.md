# Inlet source: Deskpro

Reads the tickets (with the messages of each), people, organizations, agents and ticket departments of a [Deskpro](https://www.deskpro.com) helpdesk into a warehouse, through Deskpro's API v2 (`https://<your helpdesk>/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Deskpro's API documentation, in the shape it documents. This source has **not been run against a real Deskpro account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-deskpro-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Deskpro**, and fill in the form.

## Signing in

1. **Helpdesk address**: like `acme.deskpro.com`.
2. **API key**: in Deskpro **Admin → Apps & Integrations → API Keys → New**, written as its ID, a colon and the key (`3:ABC123`). It is sent as `Authorization: key …`.

**Test source** reads the key's user (`GET /me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Helpdesk address | required | The address of your Deskpro, like acme.deskpro.com or help.acme.example. |
| API key | required | Kept in Studio's keystore. A Deskpro API key, written as its ID, a colon and the key (like 3:ABC123): in Deskpro Admin, Apps & Integrations → API Keys → New. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `tickets` | `id` |  | Ids of the department, agent, person and organization; labels and custom fields as JSON |
| `ticket_messages` | `id` |  | The messages of each ticket |
| `people` | `id` |  |  |
| `organizations` | `id` |  |  |
| `agents` | `id` |  |  |
| `departments` | `id` |  | Ticket departments |

Every list is read 100 a page until `meta.pagination.total_pages`. Deskpro gives linked records (the person, the agent) as ids, which this source keeps as they are. This source reads every stream whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
