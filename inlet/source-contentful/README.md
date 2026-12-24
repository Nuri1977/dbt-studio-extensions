# Inlet source: Contentful

A **Contentful** source for [Rosetta Inlet](../core): reads the space, locales, content types and their fields, entries, assets and tags of a Contentful environment, and, if you choose, taxonomy concepts, through the **Content Delivery API** (published content) or the **Content Preview API** (drafts too).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Contentful's API reference, in the shape it documents. This source has **not been run against a real Contentful space yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-contentful-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Contentful**, and fill in the form.

## Signing in

1. In Contentful, **Settings → API keys → Add API key** (or open an existing one).
2. Copy the **Space ID** and the **Content Delivery API - access token** (or, to read drafts, the **Content Preview API - access token**).
3. Under **Environments & Environment Aliases**, make sure the key may read the environment you will sync.

These tokens can only read. The token goes in the `Authorization: Bearer` header and is kept in Studio's keystore. **Test source** lists the environment's locales (`GET /spaces/{space}/environments/{environment}/locales`).

## Settings

| Field | Default | Notes |
|---|---|---|
| Space ID | required | |
| Environment | `master` | An environment or an environment alias. |
| API | `delivery` | `delivery` for published content, `preview` for drafts too (needs the preview token). |
| Access token | required | Kept in Studio's keystore. |
| Data region | `us` | `eu` for a space in Contentful's EU data residency (`cdn.eu.contentful.com`). |
| Locale | the space's default | The locale to read entry and asset fields in; `*` for every locale (each field is then keyed by locale). |
| Start date | none | Read entries and assets changed on or after this day (YYYY-MM-DD). Empty for all of them. |
| Read taxonomy concepts | off | Adds the `taxonomy_concepts` stream, for organizations that use Contentful's Taxonomy. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `space` | `GET /spaces/{space}` | `id` | Full refresh |
| `locales` | `GET …/locales` | `id` | Full refresh |
| `content_types` | `GET …/content_types` | `id` | Full refresh |
| `content_type_fields` | `GET …/content_types` (each type's `fields`) | `content_type_id`, `id` | Full refresh |
| `entries` | `GET …/entries` | `id` | Incremental on `updated_at` |
| `assets` | `GET …/assets` | `id` | Incremental on `updated_at` |
| `tags` | `GET …/tags` | `id` | Full refresh |
| `taxonomy_concepts` (if chosen) | `GET /spaces/{space}/taxonomy/concepts` | `id` | Full refresh |

- **Entries and assets** are asked for oldest change first (`order=sys.updatedAt,sys.id`) from the saved cursor (`sys.updatedAt[gte]`), 200 a page, and paged with the cursor-based paging the Delivery API offers (`cursor=true`, then the `pages.next` link), so a long read never runs into the `skip` limit. Linked entries are not included (`include=0`); links stay as JSON in `fields`.
- Entry and asset fields are kept in `fields` (JSON), in the chosen locale. Tags and taxonomy concepts on each entry and asset become `tag_ids` and `concept_ids`.
- Locales, content types and tags are paged with `skip` and `limit=1000`; taxonomy concepts by their `pages.next` link.
- The Delivery API only shows published content, and an entry that is unpublished or deleted is not listed any more, so it stays in the warehouse as it was. Deletions are left out for now.
- Rate limits (HTTP 429 with `X-Contentful-RateLimit-Reset`) are retried.
- Left out for now: the Content Management API (versions, users, roles, webhooks), the Sync API, deleted entries and assets, and scheduled actions.

## Tests

- `npm test`: the config has no problems, the hosts per API and region, the token, the locale, the streams and their cursors, paging, row mapping, **Test source** (signed in, refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: a space with three locales, four content types, 1,250 entries, 340 assets, 25 tags and 130 taxonomy concepts, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,341 rows over 8 streams), new and changed data, and an incremental sync (5 entries and 3 assets; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Contentful's API reference, in the shape it documents; it was not captured from a real space.
- **Not tested against a real Contentful space yet**, and not yet run in the desktop app. The cursor-based paging of entries and assets is the part most worth checking against a real space. See [TESTING.md](../../TESTING.md) to test it.
