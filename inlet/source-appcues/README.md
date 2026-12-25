# Inlet source: Appcues

Reads the flows, checklists, pins and segments of an [Appcues](https://www.appcues.com) account into a warehouse, through Appcues' public API (`https://api.appcues.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Appcues's API documentation, in the shape it documents. This source has **not been run against a real Appcues account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-appcues-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Appcues**, and fill in the form.

## Signing in

1. **Account ID**: in Appcues, **Settings → Account**.
2. **API key** and **API secret**: **Settings → Integrations → API keys**, create a key; the secret is shown once. The two are sent as a basic sign-in.
3. **Region**: US unless your account is kept in the EU.

**Test source** lists your flows (`GET /v2/accounts/{account_id}/flows`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your Appcues account ID: in Appcues, Settings → Account. |
| API key | required | An API key: in Appcues, Settings → Integrations → API keys, create a key. |
| API secret | required | Kept in Studio's keystore. The secret shown once with that key. The two are sent as a basic sign-in. |
| Region | `us` | us (api.appcues.com) for most accounts, or eu (api.eu.appcues.com) for an account kept in the EU. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `flows` | `id` |  | Published or draft; tags as JSON |
| `checklists` | `id` |  | Their items as JSON |
| `pins` | `id` |  | Hotspots and tooltips |
| `segments` | `id` |  | Their conditions as JSON |

These lists have no paging or filter for what changed, so each is read whole on each sync. Flow events (who saw what) come from Appcues' export jobs, which this source does not read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
