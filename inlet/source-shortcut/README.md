# Inlet source: Shortcut

A **Shortcut** source for [Rosetta Inlet](../core): reads the stories, epics, iterations, workflows, labels and members of a Shortcut workspace through the **Shortcut REST API v3 (`https://api.app.shortcut.com/api/v3`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Shortcut's API reference, in the shape it documents. This source has **not been run against a real Shortcut workspace yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-shortcut-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Shortcut**, and fill in the form.

## Signing in

In Shortcut, open **Settings → Your Account → API Tokens**, make a token and paste it. It is sent as the `Shortcut-Token` header and reads what its member can see. **Test source** reads the token's member (`GET /member`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | A Shortcut API token. Sent as the Shortcut-Token header. |
| Start date | none | Read stories updated on or after this day (YYYY-MM-DD) on the first sync. Empty for every story. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `stories` | `GET /search/stories` | `id` | Incremental on `updated_at` |
| `epics` | `GET /epics` | `id` | Full refresh |
| `iterations` | `GET /iterations` | `id` | Full refresh |
| `workflows` | `GET /workflows` | `id` | Full refresh |
| `labels` | `GET /labels` | `id` | Full refresh |
| `members` | `GET /members` | `id` | Full refresh |

- Stories are found with Shortcut's search (`updated:YYYY-MM-DD..*`, 25 a page, full detail), following the `next` link of each answer. Search works by the day, so an incremental sync asks from the day of the saved `updated_at` and drops the stories older than it.
- A story's labels are kept as a list of names (`label_names`); a workflow's states are kept whole as JSON.
- Left out for now: story comments, tasks and history, objectives, groups and custom fields.

## Tests

- `npm test`: the config has no problems, sign-in, the search query, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (157 rows over 6 streams, with one rate limit answer), new and changed data, and an incremental sync (54 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Shortcut's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Shortcut workspace yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
