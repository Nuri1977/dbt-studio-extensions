# Inlet source: Canny

A **Canny** source for [Rosetta Inlet](../core): reads boards, categories, tags, posts, comments, status changes, users, companies and changelog entries of a Canny account through the **Canny API** (`https://canny.io/api`, v1 and v2).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one small template hook in [hooks.js](hooks.js) that builds the body of the cursor-paged calls. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Canny's API reference, in the shape it documents. This source has **not been run against a real Canny account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-canny-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Canny**, and fill in the form.

## Signing in

Every Canny API call is a `POST` with your **secret API key** in its JSON body (`apiKey`). An owner or admin finds it in Canny under **Settings → API & Webhooks**. The key reads the whole account, private boards included.

**Test source** lists the boards (`POST /api/v1/boards/list`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | The secret API key. Kept in Studio's keystore. |
| Start date | none | Read comments and status changes made on or after this day (YYYY-MM-DD). Empty for all. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `boards` | `POST /api/v1/boards/list` | `id` | Full refresh |
| `categories` | `POST /api/v1/categories/list` | `id` | Full refresh |
| `tags` | `POST /api/v1/tags/list` | `id` | Full refresh |
| `posts` | `POST /api/v1/posts/list` | `id` | Full refresh |
| `comments` | `POST /api/v2/comments/list` | `id` | Incremental on `created` |
| `status_changes` | `POST /api/v2/status_changes/list` | `id` | Incremental on `created` |
| `users` | `POST /api/v2/users/list` | `id` | Full refresh |
| `companies` | `POST /api/v2/companies/list` | `id` | Full refresh |
| `changelog_entries` | `POST /api/v1/entries/list` | `id` | Full refresh |

- **Paging** as Canny documents it: the v1 lists by `skip` and `limit=100` until `hasMore` is false (posts asked for oldest first, so pages stay stable while new posts arrive); the v2 lists by the `cursor` of the last answer, `limit=100` (their most), while `hasNextPage` is true.
- **Comments and status changes** come newest first and have no date filter, so an incremental sync reads from the newest back and stops at the first page that reaches older than the saved cursor (or the start date). The newest one already read is read again.
- Posts keep their tags as `tag_ids`, and custom fields, image links, linked Jira issues, Linear issue IDs, ClickUp tasks, roadmaps and merge history as JSON. Nested objects become ID columns (`board_id`, `author_id`, `post_id` ...).
- Times are timestamps with a time zone. Errors come as `{ "error": "..." }`; HTTP 429 is retried with a growing wait.
- Left out for now: votes, roadmaps, groups, ideas, insights, opportunities and autopilot data.

## Tests

- `npm test`: the config has no problems, the key in each body, cursor bodies, paging per list, the newest-first stop for comments and status changes, **Test source** (signed in, refused key, no key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 4 boards, 30 categories, 150 tags, 640 posts, 2,600 comments, 400 status changes, 520 users, 140 companies and 35 changelog entries, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,179 rows over 9 streams), new and changed data, and an incremental sync (6 comments and 3 status changes; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Canny's own API reference (developers.canny.io), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Canny account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
