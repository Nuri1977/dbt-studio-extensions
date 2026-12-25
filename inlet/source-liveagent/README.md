# Inlet source: LiveAgent

Reads the agents, departments, tickets, contacts and tags of a [LiveAgent](https://www.liveagent.com) account into a warehouse, through LiveAgent's API v3 (`https://<account>.ladesk.com/api/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from LiveAgent's API documentation, in the shape it documents. This source has **not been run against a real LiveAgent account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-liveagent-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → LiveAgent**, and fill in the form.

## Signing in

1. **Account address**: your LiveAgent address, like `acme.ladesk.com`.
2. **API key**: in LiveAgent, **Configuration → System → API → Add API key** (API v3), with read access. It is sent in the `apikey` header.

**Test source** lists the departments (`GET /departments`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account address | required | Your LiveAgent address, like acme.ladesk.com (or your own domain if LiveAgent runs on one). |
| API key | required | Kept in Studio's keystore. A LiveAgent API v3 key: in LiveAgent, Configuration → System → API → Add API key, with read access. |
| Start date | none | Read tickets changed on or after this day (YYYY-MM-DD). Empty for the last year. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `agents` | `id` |  |  |
| `departments` | `department_id` |  |  |
| `tickets` | `id` | `date_changed` | Read by date_changed, from the last change read; tags and custom fields as JSON |
| `contacts` | `id` |  | Emails and phones as JSON |
| `tags` | `id` |  |  |

Agents, tickets and contacts are read 100 a page with `_page` and `_perPage`. Tickets are filtered with `_filters` on `date_changed` and sorted by it, so after the first sync only changed tickets are read. LiveAgent's times are text without a zone (`2026-11-01 10:00:00`) and are written as UTC; if your account shows another time zone, they are off by that much. Departments, contacts and tags are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
