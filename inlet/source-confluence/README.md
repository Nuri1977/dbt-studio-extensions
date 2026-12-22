# Inlet source: Confluence

A **Confluence** source for [Rosetta Inlet](../core): reads spaces, pages, blog posts, footer and inline comments, attachments and labels of a Confluence Cloud site through Confluence's REST API v2 (`https://<site>.atlassian.net/wiki/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-confluence-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Confluence**, and fill in the form.

## Signing in

An Atlassian account's email and an API token, sent as HTTP Basic. The connector reads what that account can see in Confluence, so use an account that can view the spaces you want (a dedicated read-only account is best).

1. Sign in to id.atlassian.com as that account, open **Security → API tokens** (Create and manage API tokens).
2. **Create API token** (the plain kind, without scopes; a token with scopes only works through Atlassian's API gateway, which this connector does not use), give it a name and an expiry, and copy it.
3. In the Inlet form, enter the site (`rosetta`, `rosetta.atlassian.net` or the whole address), the account's email and the token. The token is kept in Studio's keystore.

**Test source** reads the first page of spaces and says how many the account can see.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site | required | Your Confluence Cloud address or its first part: `rosetta` or `rosetta.atlassian.net`. |
| Email | required | The email of the Atlassian account the API token belongs to. |
| API token | required | Made at id.atlassian.com → Security → API tokens (a token without scopes). Kept in Studio's keystore. |
| Page content | `false` | Also read the content of pages, blog posts and comments, in Confluence storage format (an XHTML text), into `body_storage`. Makes the answers larger. |
| Start date | none | Pages, blog posts, comments and attachments changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `spaces` | `GET /spaces` | `id` | full refresh |
| `pages` | `GET /pages?status=current,archived` | `id` | `last_modified_at` |
| `blog_posts` | `GET /blogposts` | `id` | `last_modified_at` |
| `footer_comments` | `GET /footer-comments` | `id` | `last_modified_at` |
| `inline_comments` | `GET /inline-comments` | `id` | `last_modified_at` |
| `attachments` | `GET /attachments` | `id` | `last_modified_at` |
| `labels` | `GET /labels` | `id` | full refresh |
| `page_labels` | `GET /labels/{id}/pages` | `label_id, page_id` | full refresh |

- The API v2 has no "changed since" filter, so pages, blog posts, comments and attachments are read 250 at a time newest change first (`sort=-modified-date`) through the `next` links, and an incremental sync stops at the first answer that reaches back past where the last one ended. `last_modified_at` is the time of the current version (`version.createdAt`); the newest item of the last sync is read again (the warehouse keeps one row per `id`). Deleted items are not seen by an incremental sync, and items moved to the trash drop out of the default status filter without a change being read.
- Spaces, labels and which pages carry which label are read in full every sync: the API has no change time for them. `page_labels` makes one request per label (and more for labels on more than 250 pages).
- Pages include archived pages (`status` says which); blog posts and comments are the current ones. Each page, blog post and comment has its version number, version message, whether it was a minor edit and who made it, and a `url` to open it; attachments have a `download_link`.
- Left out for now: page and blog post history (earlier versions), labels of blog posts and attachments, comment replies' threads beyond `parent_comment_id`, whiteboards, databases, custom content, space permissions and users (the API v2 lists account IDs only).
- Atlassian limits requests by cost and time; answers 429 (with `Retry-After`) and 5xx are waited out and retried.

## Tests

- `npm test`: the config has no problems, the site setting, row mapping, sign-in shape, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 4 spaces, 620 pages (21 archived, three answers of 250), 45 blog posts, 300 footer comments (two answers), 80 inline comments, 140 attachments, 9 labels and 642 page labels (one label on 260 pages, two answers), a refused API token, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync with page content (1,840 rows over 8 streams), edited and new content, and an incremental sync (679 rows: 6 edited and 3 new pages, 2 new blog posts, 4 new footer comments, 1 resolved inline comment, 2 new attachments, the newest item of each of those streams again, and spaces, labels and page labels in full; it reads one answer of pages instead of three). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Atlassian's own API reference, in the shape it documents; it was not captured from a real site.
- **Not tested against a real Confluence site yet**, and not yet run in the desktop app. A run with a real site may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
