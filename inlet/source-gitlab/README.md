# Inlet source: GitLab

A **GitLab** source for [Rosetta Inlet](../core): reads projects, groups, issues, merge requests, pipelines, commits, releases, milestones and project members from GitLab.com or a self-managed GitLab, through GitLab's REST API v4 (`https://gitlab.com/api/v4`, or `/api/v4` on your own GitLab).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gitlab-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → GitLab**, and fill in the form.

## Signing in

An access token with the **`read_api`** scope (read access to the API, no write). Any of these works:

- **Personal access token**: your avatar → **Edit profile** → **Access tokens** → **Add new token**, tick `read_api`, set an expiry date, and copy the token. It reads what your user can see.
- **Group access token** (where your GitLab plan offers them): the group's **Settings → Access tokens**, role **Reporter** (enough to read issues, merge requests, pipelines and code), scope `read_api`. It reads the group's projects.
- **Project access token** (where your GitLab plan offers them): the project's **Settings → Access tokens**, role **Reporter**, scope `read_api`. It reads that one project; name it under **Projects**.

The token is sent in the `PRIVATE-TOKEN` header and kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| GitLab address | `https://gitlab.com` | `https://gitlab.com`, or the https address of your self-managed GitLab (with its folder if it is in one). A trailing `/api/v4` is taken off. |
| Access token | required | A personal, group or project access token with the read_api scope, at least Reporter. Kept in Studio's keystore. |
| Groups | none | Read the projects of these groups and their subgroups, by path (`rosetta`, `rosetta/data`) or ID, separated by commas. Projects only shared with a group are left out. |
| Projects | none | Also read these projects, by path (`rosetta/studio`) or ID, separated by commas. With no groups and no projects, every project you are a member of is read. |
| Start date | none | Issues, merge requests, pipelines and commits changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `projects` | `GET /projects?membership=true`, `GET /groups/{id}/projects`, `GET /projects/{id}` | `id` | full refresh |
| `groups` | `GET /groups`, or `GET /groups/{id}` and `GET /groups/{id}/descendant_groups` | `id` | full refresh |
| `issues` | `GET /projects/{id}/issues` | `id` | `updated_at` |
| `merge_requests` | `GET /projects/{id}/merge_requests` | `id` | `updated_at` |
| `pipelines` | `GET /projects/{id}/pipelines` | `id` | `updated_at` |
| `commits` | `GET /projects/{id}/repository/commits` | `project_id, id` | `committed_date` |
| `releases` | `GET /projects/{id}/releases` | `project_id, tag_name` | full refresh |
| `milestones` | `GET /projects/{id}/milestones` | `id` | full refresh |
| `project_members` | `GET /projects/{id}/members/all` | `project_id, id` | full refresh |

- Everything but `projects` and `groups` is read per project, for each project that `projects` lists; projects in several groups are read once. `groups` lists the named groups and their subgroups, or, with no groups named, the groups you are a member of.
- `issues`, `merge_requests` and `pipelines` ask only for what changed since the saved cursor (`updated_after`, `order_by=updated_at`, `sort=asc`); GitLab's filter is "on or after", so the newest record is read again on each sync. Issues and merge requests of every state are read (`scope=all`, `state=all`).
- `commits` are read from each project's default branch with `since` (by commit date), newest first. A commit that is merged later with an older commit date is not picked up by an incremental sync.
- A project whose issues, merge requests, CI/CD, repository or releases are switched off, or whose repository is empty, is skipped for that stream (GitLab would answer 403 or 404).
- `releases`, `milestones` and `project_members` are read in full on every sync; releases and members have no "changed since" filter, and milestones are few (their `updated_after` filter is not in every GitLab version). `project_members` includes members inherited from groups, with their effective `access_level` (10 Guest, 20 Reporter, 30 Developer, 40 Maintainer, 50 Owner).
- `assignees`, `reviewers`, `labels`, `milestones`, `topics` and `parent_ids` are JSON lists of names (or SHAs).
- Pages are 100 records, following the `Link` header. Rate limits (HTTP 429 "Retry later") are waited out with `Retry-After` and retried. GitLab.com and most self-managed instances limit API requests per minute; each per-project stream lists the projects again first, so a sync of many projects makes a few more requests.
- Left out for now: notes (comments), jobs, deployments, environments, branches, tags, wikis, and users outside project membership.

## Tests

- `npm test`: the config has no problems, the group and project settings, row mapping, the sign-in, reading the projects you are a member of, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two groups (one with a subgroup), five projects (one archived, one with CI/CD off and an empty repository, one only shared with the group), 330 issues, 150 merge requests, 200 pipelines, 320 commits, 11 releases, 10 milestones and 17 members in the read projects, served with offset pages and a Link header, `updated_after`, `since`, `order_by` and `sort`, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,044 rows over 9 streams), new and changed data, and an incremental sync (68 rows: 7 issues, 3 merge requests, 6 pipelines, 6 commits, and the full-refresh streams in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from GitLab's own REST API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real GitLab account yet** (GitLab.com or self-managed), and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
