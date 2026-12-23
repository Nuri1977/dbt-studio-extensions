# Inlet source: Smartsheet

A **Smartsheet** source for [Rosetta Inlet](../core): reads the rows of your sheets (each row's cells keyed by column title), the sheets and their columns, workspaces, reports, dashboards, users and groups through **Smartsheet API 2.0** (`https://api.smartsheet.com/2.0`, or the EU, Australia or Gov host).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one small hook ([hooks.js](hooks.js)) that turns a row's cells into an object keyed by column title. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Smartsheet's API reference, in the shape it documents. This source has **not been run against a real Smartsheet account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-smartsheet-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Smartsheet**, and fill in the form.

## Signing in

Smartsheet takes an **API access token**, sent as a Bearer token.

1. In Smartsheet, click your account picture (bottom left) → **Apps & Integrations…** → **API Access**.
2. **Generate new access token**, give it a name (`Rosetta Inlet`), and copy it at once: it is shown only once.
3. In the form, paste the token and pick the **region** your account is in: `us` for app.smartsheet.com, `eu` for app.smartsheet.eu, `au` for app.smartsheet.au, `gov` for Smartsheet Gov. A token works only in its own region.

The token reads what your own user can see: the sheets, reports, dashboards and workspaces shared with you. The users list is the organization's; some user fields (admin, licensed sheet creator ...) are given to system admins only. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API access token | required | From Apps & Integrations… → API Access. Kept in Studio's keystore. |
| Region | `us` | `us`, `eu`, `au` or `gov`: picks `api.smartsheet.com`, `api.smartsheet.eu`, `api.smartsheet.au` or `api.smartsheetgov.com`. |
| Sheets | all | Sheet IDs or names to read rows and columns of, separated by commas (`Project Plan, 4583173393803140`). A sheet's ID is in File → Properties. Empty for every sheet you can see. |
| Start date | none | Read rows changed on or after this day (YYYY-MM-DD). Empty for all rows. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `sheets` | `GET /sheets` | `id` | Full refresh |
| `columns` | `GET /sheets/{id}/columns` | `sheet_id`, `id` | Full refresh |
| `rows` | `GET /sheets/{id}` | `sheet_id`, `id` | Incremental on `modified_at` |
| `workspaces` | `GET /workspaces` | `id` | Full refresh |
| `reports` | `GET /reports` | `id` | Full refresh |
| `dashboards` | `GET /sights` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |
| `groups` | `GET /groups` | `id` | Full refresh |

- Every sheet has its own columns, so the rows of all sheets go to one `rows` table with the sheet in `sheet_id` and `sheet_name`, and the cells as JSON: `values` (each cell's value, keyed by column title: `{"Task Name": "Plan", "Done": true}`), `display_values` (the cells as Smartsheet shows them: formatted numbers, contact names) and `cells` (the cells as the API gives them, with column IDs and formulas). The `columns` table says each column's title, type and options, for turning `values` into typed columns in a model.
- **Rows** are read sheet by sheet, 500 to a page, with `rowsModifiedSince=<saved cursor>` (or the start date), so an incremental sync reads only the changed rows, and only of sheets whose `modifiedAt` is at or after the cursor. Smartsheet answers a page past the end with the last page again, so a sheet's rows stop at a short page or when the pages cover its `totalRowCount`; a page read twice is kept once. Rows come with `createdBy` and `modifiedBy` (as emails, `include=writerInfo`); cells that were never filled in are left out (`exclude=nonexistentCells`).
- The saved cursor is one for all sheets together: a sheet shared with you later, whose last change is older than the cursor, is read on the next full refresh. Deleted rows are not read on an incremental sync (Smartsheet lists only current rows); a full refresh drops them.
- Sheets, columns, reports, users and groups are paged with `page` and `pageSize` (100) up to `totalPages`; workspaces and dashboards with `maxItems` (100) and `lastKey`, as Smartsheet now requires for them.
- Multi-contact and multi-select (multi-picklist) cells come as text, as the API gives them by default.
- Smartsheet allows 300 requests a minute for a token. Answers 429 (error 4003) are waited out (with the server's Retry-After when it sends one) and retried.
- Left out for now: cell history, attachments, discussions and comments, report rows, dashboard widgets, sheet summary fields, folders and workspace contents, sharing, and webhooks.

## Tests

- `npm test`: the config has no problems, the region hosts, Bearer sign-in, sheet picking by name or ID, error texts, the cell hooks, `rowsModifiedSince` and the row paging stop, sheets skipped when unchanged, row and column mapping, both kinds of paging, **Test source** (signed in, a refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 5 sheets (4 named) with 1,130 rows and 25 columns of every common type, 130 workspaces, 12 reports, 7 dashboards, 130 users and 4 groups, with both kinds of paging, a page past the end and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,350 rows over 8 streams), new and changed rows, a changed column, a new user, and an incremental sync (5 rows; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Smartsheet's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Smartsheet account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
