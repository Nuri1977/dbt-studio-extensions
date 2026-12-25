# Inlet source: WordPress

A **WordPress** source for [Rosetta Inlet](../core): reads the posts, pages, comments, categories, tags, users and media of a self-hosted WordPress site (5.6 or later) through the **WordPress REST API** (`<your site>/wp-json/wp/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from WordPress's API documentation, in the shape it documents. This source has **not been run against a real WordPress account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-wordpress-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → WordPress**, and fill in the form.

## Signing in

1. **Site address**: such as `https://blog.example.com`.
2. **User name** and **Application password**: in WordPress, **Users → Profile → Application Passwords → Add New**. They are sent with Basic sign-in, so the site needs HTTPS.

**Test source** reads your own user (`GET /wp-json/wp/v2/users/me`). The password is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site address | required | The address of the site, such as https://blog.example.com (WordPress 5.6 or later, with the REST API on). |
| User name | required | The WordPress user name the application password belongs to. |
| Application password | required | Kept in Studio's keystore. Users → Profile → Application Passwords → Add New. The spaces in it can stay. |
| Start date | none | Read posts and pages changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `posts` | `id` | `modified_at` | Drafts and private posts too; HTML as text |
| `pages` | `id` | `modified_at` | Drafts and private pages too |
| `comments` | `id` |  | Approved comments |
| `categories` | `id` |  |  |
| `tags` | `id` |  |  |
| `users` | `id` |  | Public profile fields only |
| `media` | `id` |  |  |

Lists are read 100 to a page, following the `Link` header. Times are read from the GMT fields (`date_gmt`, `modified_gmt`), not the site's local time. Posts and pages are asked for in change order from the start date, or from an hour before the newest change already read. Sites on WordPress.com with the hosted API are not covered.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
