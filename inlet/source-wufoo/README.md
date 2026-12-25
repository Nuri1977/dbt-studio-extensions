# Inlet source: Wufoo

Reads the forms, form fields, entries, reports and users of a [Wufoo](https://www.wufoo.com) account into a warehouse, through Wufoo's REST API (`https://<subdomain>.wufoo.com/api/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Wufoo's API documentation, in the shape it documents. This source has **not been run against a real Wufoo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-wufoo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Wufoo**, and fill in the form.

## Signing in

1. **Subdomain**: the first part of your Wufoo address, `acme` for `acme.wufoo.com`.
2. **API key**: on the **Forms** page, open **More → API Information** on any form. The key reads the whole account.

**Test source** lists the forms. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | required | The first part of your Wufoo address: acme for acme.wufoo.com. |
| API key | required | Kept in Studio's keystore. In Wufoo, open the Forms page, then More → API Information on any form. The key reads the whole account. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `forms` | `hash` |  | Forms |
| `form_fields` | `form_hash`, `id` |  | The fields of each form; `id` is the FieldN name the entries use |
| `entries` | `form_hash`, `entry_id` |  | Entries of each form; the answers, keyed by field id, as JSON |
| `reports` | `hash` |  | Reports |
| `users` | `hash` |  | Users of the account (their API keys are not read) |

Every stream is read whole each sync; entries are read 100 a page, form by form. Wufoo sends times in the account's time zone as `YYYY-MM-DD HH:MM:SS`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
