# Inlet source: Braze

A **Braze** source for [Rosetta Inlet](../core): reads the campaigns, Canvases, segments, content blocks and email templates of a Braze workspace through the **Braze REST API**, at the workspace's own REST endpoint (such as `https://rest.iad-01.braze.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Braze's API reference, in the shape it documents. This source has **not been run against a real Braze workspace yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-braze-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Braze**, and fill in the form.

## Signing in

In Braze, open **Settings → APIs and Identifiers**. Copy the **REST endpoint** shown there and make a **REST API key** with the permissions `campaigns.list`, `canvas.list`, `segments.list`, `content_blocks.list` and `templates.email.list`. The key is sent as a bearer token; only a `rest.*.braze.com` or `rest.*.braze.eu` endpoint is accepted. **Test source** lists the first page of campaigns. Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| REST endpoint | required | The workspace's REST endpoint, such as `https://rest.iad-01.braze.com` or `https://rest.fra-01.braze.eu`. |
| REST API key | required | A REST API key with the permissions above. |
| Start date | none | Read campaigns and Canvases last edited on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `campaigns` | `GET /campaigns/list` | `id` | Incremental on `last_edited` |
| `canvases` | `GET /canvas/list` | `id` | Incremental on `last_edited` |
| `segments` | `GET /segments/list` | `id` | Full refresh |
| `content_blocks` | `GET /content_blocks/list` | `content_block_id` | Full refresh |
| `email_templates` | `GET /templates/email/list` | `email_template_id` | Full refresh |

- Campaigns, Canvases and segments are read 100 a page from page 0; campaigns and Canvases include archived ones and are asked with `last_edit.time[gt]` (to the second, strictly after the start date or the saved `last_edited`). Content blocks and email templates are read 1,000 at a time with `limit` and `offset`.
- The lists carry what Braze's list endpoints return (names, tags, edit times); the full settings and statistics of each campaign or Canvas are left out for now, as are the custom events list, catalogs and user exports.

## Tests

- `npm test`: the config has no problems, sign-in and the endpoint check, the edited-after filter, paging, **Test source** (signed in, refused credentials, a wrong endpoint) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (234 rows over 5 streams, with one rate limit answer), new and changed data, and an incremental sync (41 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Braze's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Braze workspace yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
