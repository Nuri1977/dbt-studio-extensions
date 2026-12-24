# Inlet source: Loop Returns

A **Loop Returns** source for [Rosetta Inlet](../core): reads the returns of a Loop shop, with their returned items and exchanges, through the **Loop API v1** detailed return list (`https://api.loopreturns.com/api/v1/warehouse/return/list`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Loop Returns's API documentation, in the shape it documents. This source has **not been run against a real Loop Returns account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-loop-returns-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Loop Returns**, and fill in the form.

## Signing in

1. **API key**: in Loop, **Tools & integrations → Developers → Generate API key**, with the **Returns** scope. It is sent in the `X-Authorization` header.

**Test source** asks for the returns of the last day. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Loop: Tools & integrations → Developers → Generate API key, with the Returns scope. |
| Start date | none | Read returns changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `returns` | `id` |  | Money fields as Loop totals them |
| `return_line_items` | `id` | `return_updated_at` | The items returned, one row each |
| `return_exchanges` | `id` | `return_updated_at` | The items given in exchange |

All three streams read the same list, 100 to a page, following `nextPageUrl`, with `filter=updated_at` from a day before the newest change read up to the sync's start (`from` and `to` in UTC).

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
