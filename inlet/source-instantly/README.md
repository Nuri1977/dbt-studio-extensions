# Inlet source: Instantly

An **Instantly** source for [Rosetta Inlet](../core): reads the campaigns, leads, sending accounts and emails of an Instantly workspace through the **Instantly API v2** (`https://api.instantly.ai/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Instantly's API documentation, in the shape it documents. This source has **not been run against a real Instantly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-instantly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Instantly**, and fill in the form.

## Signing in

1. **API key**: in Instantly, **Settings → Integrations → API keys**, create a v2 key with read scopes (`all:read`, or the read scopes of campaigns, leads, accounts and emails). It is sent as a bearer token.

**Test source** reads your workspace (`GET /workspaces/current`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An API v2 key: in Instantly, Settings → Integrations → API keys, create a key with read scopes (all:read, or campaigns, leads, accounts and emails read). |
| Start date | none | Read emails sent or received on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `campaigns` | `id` |  | Schedule, sequences and sending accounts as JSON |
| `leads` | `id` |  | Read with POST /leads/list; custom fields as JSON |
| `accounts` | `email` |  | Your sending email accounts; key is the address |
| `emails` | `id` | `timestamp_created` | Oldest first, from the start date |

An incremental sync reads emails added since an hour before the newest one it has read; the warehouse keeps one row an email. Campaigns, leads and accounts are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
