# Inlet source: Discourse

A **Discourse** source for [Rosetta Inlet](../core): reads the topics, posts, categories, users, groups and tags of a Discourse forum through the **Discourse API**, on a hosted or self-hosted forum.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Discourse's API documentation, in the shape it documents. This source has **not been run against a real Discourse account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-discourse-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Discourse**, and fill in the form.

## Signing in

1. **Forum address**: such as `https://forum.example.com`.
2. **API key**: in Discourse, **Admin → Advanced → API keys → New API key**. A read-only key is enough.
3. **API user name**: the user the key acts as: `system` for a key made for all users. The users stream needs an admin.

The key and user name are sent as the `Api-Key` and `Api-Username` headers. **Test source** reads the current session (`GET /session/current.json`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Forum address | required | The address of your forum, such as https://forum.example.com. |
| API key | required | Kept in Studio's keystore. An admin API key: Admin → Advanced → API keys → New API key, for all users or one user, read-only scope is enough. |
| API user name | `system` | The user the key acts as. system for a key made for all users; an admin user for the users stream. |
| Start date | none | Read posts made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `topics` | `id` |  | The latest topics, as /latest shows them; tags and posters as JSON |
| `posts` | `id` | `created_at` | Newest first; raw text and cooked HTML |
| `categories` | `id` |  |  |
| `users` | `id` |  | Needs an admin user; emails included |
| `groups` | `id` |  |  |
| `tags` | `id` |  | Keyed on the tag's name |

Posts come newest first, 50 to a page; a sync stops asking for older pages once a page reaches back past where it starts (the start date, or a day before the newest post it has read), so an incremental sync reads only new posts. Topics are the ones the forum's /latest page lists, 30 to a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
