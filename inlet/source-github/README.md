# Inlet source: GitHub

A **GitHub** source for [Rosetta Inlet](../core): reads repositories, issues, pull requests, issue comments, commits and releases from the GitHub repositories you name, through GitHub's REST API (`https://api.github.com`, version `2026-03-10`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-github-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → GitHub**, and fill in the form.

## Signing in

A personal access token. A fine-grained token needs read access to **Metadata**, **Contents**, **Issues** and **Pull requests** of each repository; a classic token needs the `repo` scope (or `public_repo` for public repositories only). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | A fine-grained token with read access to Metadata, Contents, Issues and Pull requests of the repositories (Settings → Developer settings → Personal access tokens), or a classic token with the repo scope. Kept in Studio's keystore. |
| Repositories | required | One or more repositories as owner/name, separated by commas: rosetta/studio, rosetta/docs. |
| Start date | none | Issues, pull requests, comments and commits changed on or after this day (YYYY-MM-DD). Empty for all history. |
| API version | `2026-03-10` | Sent as X-GitHub-Api-Version. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `repositories` | `GET /repos/{repo}` | `id` | full refresh |
| `issues` | `GET /repos/{repo}/issues` | `id` | `updated_at` |
| `pull_requests` | `GET /repos/{repo}/pulls` | `id` | `updated_at` |
| `issue_comments` | `GET /repos/{repo}/issues/comments` | `id` | `updated_at` |
| `commits` | `GET /repos/{repo}/commits` | `repository, sha` | `committed_at` |
| `releases` | `GET /repos/{repo}/releases` | `id` | full refresh |

- Every stream except `repositories` has a `repository` column (`owner/name`), so several repositories land in one table.
- GitHub lists pull requests among issues; the `issues` stream leaves them out, and `pull_requests` reads them from their own list.
- `issues` and `issue_comments` ask only for what changed since the saved cursor (`since`). Pull requests have no such filter: they are read newest change first, and the read stops at the first page older than the saved cursor. Commits are read by commit date.
- `labels`, `assignees`, `requested_reviewers` and `parents` are JSON lists of names (or SHAs). Version 2026-03-10 removed the single `assignee` field and `merge_commit_sha`, so neither is a column.
- Rate limits are waited out: HTTP 429, and the 403 GitHub sends for its secondary rate limit.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two repositories with 300 issue numbers each (one in five a pull request), 400 comments, 250 commits and 12 releases per repository, served with a Link header, `since`, `sort` and `direction`, and one secondary rate limit answer) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,926 rows over 6 streams), new and changed data, and an incremental sync (46 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from GitHub's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real GitHub account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
