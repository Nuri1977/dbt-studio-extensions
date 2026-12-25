# Inlet source: Lob

Reads the addresses, postcards, letters, checks, self mailers and templates of a [Lob](https://www.lob.com) print and mail account into a warehouse, through Lob's REST API (`https://api.lob.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lob's API documentation, in the shape it documents. This source has **not been run against a real Lob account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lob-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lob**, and fill in the form.

## Signing in

1. **API key**: in Lob, **Settings → API Keys**. Use the secret live key (`live_...`) for real mail, or the test key (`test_...`) for the test environment.

**Test source** reads one address. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A secret API key: in Lob, Settings → API Keys. A live key (live_...) reads real mail; a test key (test_...) reads the test environment. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `addresses` | `id` |  | Saved addresses |
| `postcards` | `id` |  | Postcards, with their recipient and sender address ids and tracking events as JSON |
| `letters` | `id` |  | Letters |
| `checks` | `id` |  | Checks, with their amount and bank account |
| `self_mailers` | `id` |  | Self mailers |
| `templates` | `id` |  | HTML templates |

Every stream is read whole each sync, 100 rows a page, following Lob's `next_url`. It only reads, so it never sends mail.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
