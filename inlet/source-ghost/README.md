# Inlet source: Ghost

A **Ghost** source for [Rosetta Inlet](../core): reads the published posts, pages, tags, authors and tiers of a Ghost site, on Ghost(Pro) or self-hosted Ghost 5, through the **Ghost Content API** (`<your site>/ghost/api/content`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Ghost's API documentation, in the shape it documents. This source has **not been run against a real Ghost account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-ghost-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Ghost**, and fill in the form.

## Signing in

1. In Ghost Admin, **Settings → Integrations → Add custom integration**.
2. **API address**: the API URL shown there, such as `https://example.ghost.io`.
3. **Content API key**: the 26-character key shown there. It goes in the `key` query parameter of each request, as Ghost asks.

**Test source** reads the site settings (`GET /settings/`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API address | required | The API URL shown with the key, such as https://example.ghost.io or your own domain. |
| Content API key | required | Kept in Studio's keystore. Ghost Admin → Settings → Integrations → Add custom integration → Content API key. |
| Start date | none | Read posts and pages changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `posts` | `id` | `updated_at` | Published only; HTML as text, tags as a list of slugs |
| `pages` | `id` | `updated_at` | Published only |
| `tags` | `id` |  | Public and internal tags, with post counts |
| `authors` | `id` |  |  |
| `tiers` | `id` |  | Prices in the smallest unit (cents) |

The Content API only serves what a site visitor could see, so drafts, scheduled posts, members and newsletters are not read (they need the Admin API). Lists are read 100 to a page. Posts and pages are asked for in update order from the start date, or from an hour before the newest update already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
