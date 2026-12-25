# Inlet source: UserVoice

Reads the suggestions (feedback), comments, users, forums, categories, labels and statuses of a [UserVoice](https://www.uservoice.com) site into a warehouse, through UserVoice's Admin API (`https://{subdomain}.uservoice.com/api/v2/admin`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from UserVoice's API documentation, in the shape it documents. This source has **not been run against a real UserVoice account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-uservoice-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → UserVoice**, and fill in the form.

## Signing in

1. **Subdomain**: `acme` for `acme.uservoice.com`.
2. **API token**: in UserVoice, **Settings → Integrations → API**, add an API key and make a bearer token for it. It reads with the rights of the admin who made it.

**Test source** lists your forums (`GET /forums`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | required | The first part of your UserVoice address: acme for acme.uservoice.com. |
| API token | required | Kept in Studio's keystore. A bearer token for the Admin API: in UserVoice, Settings → Integrations → API, add an API key and make a token for it (it starts with an admin user's rights). |
| Start date | none | Read suggestions, comments and users changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `suggestions` | `id` | `updated_at` | Forum, category, status and creator taken out of its links; labels as JSON |
| `comments` | `id` | `updated_at` |  |
| `users` | `id` | `updated_at` |  |
| `forums` | `id` |  |  |
| `categories` | `id` |  |  |
| `labels` | `id` |  |  |
| `statuses` | `id` |  |  |

Suggestions, comments and users are read changed since an hour before the last one read (`updated_after`); forums, categories, labels and statuses are small and read whole. Pages are 100 records, followed by cursor. Answers 429 are waited out and retried.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
