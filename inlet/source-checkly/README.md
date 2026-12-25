# Inlet source: Checkly

Reads the checks, check groups, current check statuses, alert channels and maintenance windows of a [Checkly](https://www.checklyhq.com) monitoring account into a warehouse, through Checkly's REST API (`https://api.checklyhq.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Checkly's API documentation, in the shape it documents. This source has **not been run against a real Checkly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-checkly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Checkly**, and fill in the form.

## Signing in

1. **Account ID**: in Checkly, **Account Settings → General**.
2. **API key**: **User Settings → API Keys → Create API key**. It reads what your user can see in the account.

**Test source** reads one check. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | In Checkly, Account Settings → General: the account ID. |
| API key | required | Kept in Studio's keystore. A user API key: in Checkly, User Settings → API Keys → Create API key. It reads what your user can see in the account. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `checks` | `id` |  | API, browser and other checks, with locations and tags as JSON |
| `check_groups` | `id` |  | Check groups |
| `check_statuses` | `check_id` |  | The current status of each check: failing, degraded, run times |
| `alert_channels` | `id` |  | Alert channels (their settings, which can hold addresses and webhook links, are not read) |
| `maintenance_windows` | `id` |  | Maintenance windows |

Every stream is read whole each sync, 100 rows a page. Individual check results are not read: Checkly's results list takes at most six hours a call and keeps raw results for 30 days.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
