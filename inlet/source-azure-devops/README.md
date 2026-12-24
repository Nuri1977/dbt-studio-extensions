# Inlet source: Azure DevOps

An **Azure DevOps** source for [Rosetta Inlet](../core): reads projects, teams, team iterations, Git repositories, pull requests, commits, pushes, pipeline (build) definitions, completed builds, work items and users of an Azure DevOps Services organization through the **Azure DevOps REST API 7.1** (`https://dev.azure.com/<organization>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the organization name, the project list and work items. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Microsoft's Azure DevOps REST API reference, in the shape it documents. This source has **not been run against a real Azure DevOps organization yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-azure-devops-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Azure DevOps**, and fill in the form.

## Signing in

The source signs in with a **personal access token** (basic auth with an empty user name, as Azure DevOps documents).

1. In Azure DevOps, **User settings → Personal access tokens → New Token**.
2. Pick the organization (a token for "All accessible organizations" works too), and give it the read scopes: **Project and Team (Read)**, **Code (Read)**, **Build (Read)**, **Work Items (Read)** and **Graph (Read)** (for users).
3. Copy the token at once: Azure DevOps shows it only once. It expires on the date you chose; make a new one then.

**Test source** asks for the signed-in identity (`GET /_apis/connectionData`). An answer that names no one (Azure DevOps answers an unknown token with a sign-in page or an anonymous user, not always a 401) fails the check. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization | required | The name in `https://dev.azure.com/<organization>`; the whole address, or an older `https://<organization>.visualstudio.com`, works too. |
| Personal access token | required | Kept in Studio's keystore. |
| Projects | every project | Names, separated by commas or new lines, in any case. |
| Start date | 365 days back | Read commits, pushes, completed builds and work items changed on or after this day (YYYY-MM-DD). The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `projects` | `GET /_apis/projects` | `id` | Full refresh |
| `teams` | `GET /_apis/projects/{project}/teams` | `id` | Full refresh |
| `team_iterations` | `GET /{project}/{team}/_apis/work/teamsettings/iterations` | `team_id`, `id` | Full refresh |
| `repositories` | `GET /_apis/git/repositories` | `id` | Full refresh |
| `pull_requests` | `GET /{project}/_apis/git/pullrequests?searchCriteria.status=all` | `pull_request_id` | Full refresh |
| `commits` | `GET /{project}/_apis/git/repositories/{repo}/commits` | `repository_id`, `commit_id` | Incremental on `committer_date` |
| `pushes` | `GET /{project}/_apis/git/repositories/{repo}/pushes` | `repository_id`, `push_id` | Incremental on `date` |
| `build_definitions` | `GET /{project}/_apis/build/definitions` | `project_id`, `id` | Full refresh |
| `builds` | `GET /{project}/_apis/build/builds?statusFilter=completed` | `project_id`, `id` | Incremental on `finish_time` |
| `work_items` | `POST /{project}/_apis/wit/wiql`, then `POST /{project}/_apis/wit/workitemsbatch` | `id` | Incremental on `changed_date` |
| `users` | `GET https://vssps.dev.azure.com/{organization}/_apis/graph/users` | `descriptor` | Full refresh |

- **Paging** as each endpoint documents it: projects, build definitions, builds and Graph users by the `x-ms-continuationtoken` header; teams, pull requests, commits and pushes by `$top`/`$skip` (100 a page).
- **Commits and pushes** are asked for from the saved cursor (commits one day earlier, since a commit's date is set where it was made and can arrive late) with `searchCriteria.fromDate`. Disabled and empty repositories are skipped.
- **Builds** are completed builds only, oldest finish first (`queryOrder=finishTimeAscending`, `minTime`), so a running build is read once it finishes.
- **Work items**: Azure DevOps has no list of work items. Each project's work items changed since the cursor are found with a WIQL query (IDs only, at most 20,000 an answer, `timePrecision=true`), oldest change first, then read 200 at a time with `workitemsbatch`. A full answer goes on from the last work item's changed date; work items read twice are kept once. Every field is kept in `fields` (JSON), with the common ones as columns.
- Reviewers, labels, merge options and build trigger info are JSON. Identities become name and unique name columns.
- Rate limits (HTTP 429 with `Retry-After`) are retried. Azure DevOps limits by usage over time.
- Left out for now: Azure Pipelines (YAML) runs and logs, releases (Classic), test runs and results, work item revisions and comments, wikis, artifacts, boards and backlogs.
- Azure DevOps Server (on your own servers) has not been tried; it may need a different address.

## Tests

- `npm test`: the config has no problems, the organization name from any address, the token as basic auth, the project list, WIQL times, streams and their cursors, the work item windows and batches (and the stop when more than a query's limit share one changed date), **Test source** (signed in, refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three projects (one not asked for), teams and sprints, four repositories (one disabled, one empty), pull requests, commits, pushes, builds (one still running), 315 work items and 50 users, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync, new and changed data, and an incremental sync. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Microsoft's Azure DevOps REST API reference, in the shape it documents; it was not captured from a real organization.
- **Not tested against a real Azure DevOps organization yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
