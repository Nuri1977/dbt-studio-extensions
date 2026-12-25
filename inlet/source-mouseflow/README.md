# Inlet source: Mouseflow

Reads the websites, session recordings (their details, not the replays), page stats and forms of a [Mouseflow](https://mouseflow.com) account into a warehouse, through Mouseflow's REST API (`https://api-us.mouseflow.com` or `https://api-eu.mouseflow.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Mouseflow's API documentation, in the shape it documents. This source has **not been run against a real Mouseflow account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mouseflow-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mouseflow**, and fill in the form.

## Signing in

1. **Email**: the address you sign in to Mouseflow with.
2. **API key**: in Mouseflow, **Account → API keys**. The page also shows your data center (US or EU).

The two are sent as a basic sign-in. **Test source** lists your websites (`GET /websites`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Email | required | The email address you sign in to Mouseflow with. |
| API key | required | Kept in Studio's keystore. In Mouseflow, Account → API keys, create a key. It is sent with the email as a basic sign-in. |
| Data center | `us` | Where your account is kept: us (api-us.mouseflow.com) or eu (api-eu.mouseflow.com). The API keys page shows which. |
| Start date | none | The first day to read recordings and page stats from (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `websites` | `id` |  |  |
| `recordings` | `id` | `created` | One row a recording, read by when it started; tags and custom variables as JSON |
| `pages` | `website_id`, `display_url` |  | Views, clicks, scroll and time on page from the start date to today; keyed by website and address |
| `forms` | `id` |  | Forms Mouseflow tracks; their fields as JSON |

Recordings are read 100 at a time from an hour before the last one read. The page stats and forms are read whole on each sync. Mouseflow limits API calls by plan; answers 429 are waited out and retried.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
