# Inlet source: Bitbucket

A **Bitbucket** source for [Rosetta Inlet](../core): reads repositories, projects, workspace members, pull requests, issues, commits, pipelines and branches of a Bitbucket Cloud workspace through Bitbucket's **REST API 2.0** (`https://api.bitbucket.org/2.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Bitbucket's API reference, in the shape it documents. This source has **not been run against a real Bitbucket workspace yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bitbucket-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Bitbucket**, and fill in the form.

## Signing in

Bitbucket Cloud takes an **API token** (with your Atlassian account email, as HTTP Basic sign-in) or an **access token** of a workspace, project or repository (as a Bearer token). App passwords stopped working on 9 June 2026.

With an API token:

1. In Bitbucket, click your profile picture → **Account settings**; on the Atlassian account page open **Security**.
2. **Create and manage API tokens → Create API token with scopes**.
3. Give it a name (`Rosetta Inlet`) and an expiry date, **Next**, pick the app **Bitbucket**, **Next**.
4. Tick the read scopes: `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `read:issue:bitbucket`, `read:pipeline:bitbucket`, `read:project:bitbucket` and `read:workspace:bitbucket` (leave out the ones whose streams you will not read). **Next → Create token**, and copy the token at once: it is shown only once.
5. In the form, type the workspace, your **Atlassian account email** (the one listed under Email aliases in your Bitbucket personal settings, not your Bitbucket username) and the token.

With an access token (a workspace access token is a Premium feature; project and repository access tokens read only their project or repository): make it in the workspace's, project's or repository's settings (**Access tokens**) with the same read scopes, and leave the email empty. An API token works without the email too, as a Bearer token.

The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Workspace | required | The workspace ID, the first part after `bitbucket.org/` in a repository address (`acme` for `bitbucket.org/acme/api`). The whole address works too. |
| Atlassian account email | empty | With an API token: your Atlassian account email (HTTP Basic). Empty sends the token as a Bearer token. |
| API token or access token | required | Read scopes are enough. Kept in Studio's keystore. |
| Repositories | all | Repository slugs to read, separated by commas (`api, web`). Empty for every repository the token can see in the workspace. |
| Start date | none | Read pull requests, issues, commits and pipelines changed or made on or after this day (YYYY-MM-DD). Empty for all history. |
| Hours to read again | `24` | Each incremental sync also reads records changed this many hours before the saved cursor, so a pipeline that was still running at the last sync is read again when it has finished. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `repositories` | `GET /repositories/{workspace}` | `uuid` | Full refresh |
| `projects` | `GET /workspaces/{workspace}/projects` | `uuid` | Full refresh |
| `workspace_members` | `GET /workspaces/{workspace}/members` | `user_uuid` | Full refresh |
| `pull_requests` | `GET /repositories/{workspace}/{repo}/pullrequests` | `repository`, `id` | Incremental on `updated_on` |
| `issues` | `GET /repositories/{workspace}/{repo}/issues` | `repository`, `id` | Incremental on `updated_on` |
| `commits` | `GET /repositories/{workspace}/{repo}/commits` | `repository`, `hash` | Incremental on `date` |
| `pipelines` | `GET /repositories/{workspace}/{repo}/pipelines` | `uuid` | Incremental on `created_on` |
| `branches` | `GET /repositories/{workspace}/{repo}/refs/branches` | `repository`, `name` | Full refresh |

- Lists are read 100 to a page (`pagelen=100`; pull requests 50, Bitbucket's most), following each answer's `next` link.
- Pull requests, issues, commits, pipelines and branches are read for each repository in turn (the named ones, or all), with the repository's full name (`workspace/slug`) in the `repository` column. Issues are asked for only of repositories with an issue tracker (`has_issues`).
- **Pull requests** (all four states: `OPEN`, `MERGED`, `DECLINED`, `SUPERSEDED`) and **issues** are asked for with Bitbucket's filter, `q=updated_on >= <cursor less Hours to read again>`, oldest change first (`sort=updated_on`).
- **Commits** and **pipelines** have no time filter, so they are read newest first (pipelines with `sort=-created_on`), and reading a repository stops at the first page that reaches back past the start (the saved cursor less **Hours to read again**, or the start date); older rows are not kept. Bitbucket lists commits of every branch in its own order, which is close to, but not exactly, newest first; **Hours to read again** covers the difference. A pipeline is keyed on its creation time, so a pipeline that runs longer than **Hours to read again** keeps the state it had when it was last read.
- The saved cursor is one per stream, for all repositories together: a repository added later (or named later in **Repositories**) is read from the saved cursor on, not from the start date. A full refresh reads it all.
- Users, branches and links become `_uuid`, `_display_name`, branch-name and `html_url` columns; commit parents are a JSON list of hashes, merge strategies JSON. Times are timestamps with a time zone.
- Rate limits (HTTP 429) are waited out and retried.
- Left out for now: pull request comments, activity and diffstats, commit statuses, tags, deployments and environments, pipeline steps and logs, issue comments, downloads, snippets, webhooks and permissions.

## Tests

- `npm test`: the config has no problems, the workspace and repository settings, Basic and Bearer sign-in, error texts, the `q` filter and states, newest-first stops and start filtering, row mapping, **Test source** (Basic, Bearer, a refused token, an unknown workspace, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 4 repositories (3 named), 3 projects, 7 members, 225 pull requests, 90 issues, 430 commits, 170 pipelines and 22 branches, with paging, a repository without an issue tracker and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (864 rows over 8 streams), new and changed pull requests and issues, new commits, a finished pipeline and a new branch, and an incremental sync (16 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Bitbucket's own API reference (REST API 2.0), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Bitbucket workspace yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
