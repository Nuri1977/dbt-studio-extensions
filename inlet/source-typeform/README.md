# Inlet source: Typeform

A **Typeform** source for [Rosetta Inlet](../core): reads workspaces, forms, form fields and responses from Typeform through Typeform's Create and Responses APIs (`https://api.typeform.com`, or an EU data center).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-typeform-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Typeform**, and fill in the form.

## Signing in

A personal access token (your avatar → **Your settings** → **Personal tokens** → **Generate a new token**) with the scopes `accounts:read`, `forms:read`, `responses:read` and `workspaces:read`. Accounts in Typeform's EU Data Center pick `api.eu.typeform.com` or `api.typeform.eu` as **Data center** (a form's responses link shows which). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | From Typeform: your avatar → Your settings → Personal tokens → Generate a new token, with the scopes accounts:read, forms:read, responses:read and workspaces:read. Kept in Studio's keystore. |
| Data center | `api.typeform.com` | api.typeform.com for most accounts. Accounts in the EU Data Center use api.eu.typeform.com or api.typeform.eu (the address in a form's responses link says which). |
| Forms | none | Only these forms, by their ID (the part after /to/ in the form's link), separated by commas. Empty for every form. |
| Start date | none | Responses submitted on or after this day (YYYY-MM-DD). Empty for all responses. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `workspaces` | `GET /workspaces` | `id` | full refresh |
| `forms` | `GET /forms` | `id` | full refresh |
| `form_fields` | `GET /forms/{id}` | `form_id, id` | full refresh |
| `responses` | `GET /forms/{id}/responses` | `response_id` | `submitted_at` |

- Responses are read per form, newest submitted first, 1,000 at a time with `before`, and are incremental by `submitted_at` (`since`, which is inclusive). Only completed responses are read.
- `answers`, `hidden` and `variables` are JSON as Typeform sends them; `form_fields` lists each form's top-level questions (a question group's own questions stay in its `properties`).
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two workspaces, 210 forms (two pages of 200) with 630 fields, and 2,510 responses to four of them (2,300 to one, three pages), and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,352 rows over 4 streams), new and changed data, and an incremental sync (9 responses: 8 new and the newest one again). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Typeform's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Typeform account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
