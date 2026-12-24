# Inlet source: CircleCI

A **CircleCI** source for [Rosetta Inlet](../core): reads projects, pipelines, workflows, jobs, schedules, contexts and the names of their environment variables, project environment variable names, workflow insights and your collaborations through the **CircleCI API v2** (`https://circleci.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few hooks in [hooks.js](hooks.js): one that reads the project list, and two that read workflows and jobs, which CircleCI lists per pipeline. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from CircleCI's API reference, in the shape it documents. This source has **not been run against a real CircleCI account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-circleci-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → CircleCI**, and fill in the form.

## Signing in

CircleCI's API takes a **personal API token** in the `Circle-Token` header. It reads what your CircleCI user may read.

1. In the CircleCI web app, **User Settings → Personal API Tokens → Create New Token**.
2. Copy it at once: CircleCI shows it only once.
3. Project API tokens are not enough: they cannot read your user, which **Test source** asks for, or contexts.

**Test source** asks for the current user (`GET /me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal API token | required | Kept in Studio's keystore. |
| Projects | required | Project slugs, separated by commas or new lines: `gh/<org>/<repo>` (GitHub OAuth), `bb/<org>/<repo>` (Bitbucket), `circleci/<org id>/<project id>` (GitHub App and GitLab projects; **Project Settings → Overview** shows it). A project's address in the web app (`https://app.circleci.com/pipelines/github/acme/api`) works too. |
| Start date | none | Read pipelines, workflows and jobs created on or after this day (YYYY-MM-DD). Empty for the last 90 days. The other streams are always read whole. |
| Hours to read again | `24` | Each incremental sync also reads pipelines (with their workflows and jobs) from this many hours before the saved cursor, so a workflow that was running at the last sync is read again with its final status. |
| Insights window | `last-90-days` | The reporting window of `workflow_insights`: last 24 hours, 7, 30, 60 or 90 days. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `projects` | `GET /project/{slug}` | `id` | Full refresh |
| `pipelines` | `GET /project/{slug}/pipeline` | `id` | Incremental on `created_at` |
| `workflows` | `GET /pipeline/{id}/workflow` for each pipeline read | `id` | Incremental on `created_at` |
| `jobs` | `GET /workflow/{id}/job` for each workflow read | `id` | Incremental on `workflow_created_at` |
| `schedules` | `GET /project/{slug}/schedule` | `id` | Full refresh |
| `project_environment_variables` | `GET /project/{slug}/envvar` | `project_slug`, `name` | Full refresh |
| `workflow_insights` | `GET /insights/{slug}/workflows` (all branches) | `project_slug`, `name` | Full refresh |
| `contexts` | `GET /context?owner-id=…` (each project's organization) | `id` | Full refresh |
| `context_environment_variables` | `GET /context/{id}/environment-variable` | `context_id`, `variable` | Full refresh |
| `collaborations` | `GET /me/collaborations` | `id` | Full refresh |

- **Paging**: every list is followed with the `next_page_token` of each answer, sent back as `page-token`.
- **Pipelines** come newest first and the API has no filter on time, so a sync pages through them until a page goes past where the read starts (the saved cursor less **Hours to read again**, or the start date) and keeps only the pipelines from there on. **Workflows** and **jobs** are read the same way: for each of those pipelines, its workflows, and for each workflow, its jobs. Each job carries its workflow (`workflow_id`, `workflow_name`, `workflow_created_at`) and pipeline (`pipeline_id`, `pipeline_number`).
- The saved cursor is one for the stream, across all projects.
- **Environment variables** are read by name only. CircleCI never gives back a context variable's value, and a project variable's value only masked; neither is kept.
- **Contexts** are read for the organization of each project; projects of one organization share its contexts, which are kept once.
- Pipeline errors and trigger parameters, schedule timetables and parameters, job dependencies and requirements are JSON.
- Rate limits (HTTP 429) are retried with the wait CircleCI sends in `Retry-After`.
- Left out for now: test results, artifacts, job details (`/project/{slug}/job/{number}`), flaky tests, per-job insights, checkout keys, webhooks, OIDC claims and the usage export.

## Tests

- `npm test`: the config has no problems, the token header, the project list (slugs and web app addresses), the start and the insights window, the incremental streams and their look-back, paging that stops past the start, row mapping, the workflows and jobs hooks, **Test source** (signed in, a refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2 projects with 150 and 50 pipelines over five to six weeks, their workflows and jobs, a schedule, 3 project environment variables, 3 contexts with 6 variables, insights and 2 collaborations, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (939 rows over 10 streams), new and changed data, and an incremental sync (5 pipelines, 6 workflows and 17 jobs, among them a workflow that finished; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from CircleCI's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real CircleCI account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
