# Inlet source: Google Sheets

A **Google Sheets** source for [Rosetta Inlet](../core): reads the tabs of a Google spreadsheet into any Inlet destination, one table per tab, with the header row as column names and column types worked out from the data.

It talks to the Sheets API (`https://sheets.googleapis.com/v4`) with Node's own `fetch` and signs a service account's token itself, so it bundles no Google library. The key is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-google-sheets-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Google Sheets**.

## Signing in

- **Service account key** (best for a team): in Google Cloud, switch on the Google Sheets API, create a service account and a JSON key, and paste the whole key file. Then **share the spreadsheet with the service account's email** (Viewer is enough), as you would with a person. The check names that email when the spreadsheet is not shared with it.
- **OAuth refresh token**: an OAuth client's ID and secret and a refresh token with the `https://www.googleapis.com/auth/spreadsheets.readonly` scope. It reads what that Google user can open.

## Settings

| Field | Default | Notes |
|---|---|---|
| Spreadsheet link or ID | | The link from the browser, or the ID in it. |
| Tabs | every visible tab | Tab names. Chart sheets are never read; hidden tabs only when named or with **Include hidden tabs**. |
| Key columns | none | `Tab: column` (several columns with commas), for example `Orders: order_id`. With a key, an incremental sync keeps the latest row per key. |
| Header row | 1 | The row with the column names; data starts on the next row. |
| Rows to sample for types | 1,000 | Column types come from this many rows under the header. |
| Rows per request | 5,000 | A big tab is read in parts of this many rows. |

## Streams

- One stream per tab, named from the tab's title in lowercase (`Products (2025)` → `products_2025`).
- Columns are the header cells. An empty header cell becomes `column_<n>`, a repeated name gets `_1`, `_2`. `_row_number` is the row's number in the sheet.
- Types from the sampled rows: whole numbers, numbers, true/false, dates (as `YYYY-MM-DD`), date-times, otherwise text. A column with mixed values is text. A value that later does not fit its column's type is left empty, and the sync's log says how many.
- Empty rows are skipped.
- **Full refresh** reads the whole tab. **Incremental** needs a cursor column you pick in the streams list (an `updated_at`, a date, an ever-growing id): the whole tab is still read, but only rows at or past the saved value are written, so add a key column to keep one row per key.

## Limits

- A sheet keeps no record of deleted rows; a full refresh (overwrite) is the way to drop them.
- Values are read as unformatted values: numbers as numbers, dates in the format the sheet shows them. A date column only becomes a date type when the sheet shows dates as `YYYY-MM-DD`; other formats come as text.
- The Sheets API allows about 60 reads a minute per user; Google's 429 answers are waited out and retried.
- Only the values are read: no formulas, notes, colours or merged-cell information.

## Tests

- `npm test`: the spreadsheet ID from a link, stream names, quoting tab titles, key columns, the spec, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/sheetsApi.js`: Google's token endpoint checking the service account's signed JWT, spreadsheet metadata with a hidden tab and a chart sheet, `values.batchGet` and `values.get` in the documented shape) through the Inlet core into a DuckDB warehouse: sign-in, a revoked refresh token, discover, a first sync (595 rows over three tabs), then 25 rows added, 3 edited, a price changed and the token expired, and an incremental sync on `updated_at` (29 Orders rows; the other two tabs whole, 96). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Google spreadsheet yet.** The recorded data follows Google's documentation; a run with a real spreadsheet may show formats or behaviour it does not.
