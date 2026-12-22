# Inlet source: Jira

A **Jira Cloud** source for [Rosetta Inlet](../core): reads issues, issue comments, worklogs, projects, users and sprints into any Inlet destination.

It talks to the Jira Cloud REST API (`/rest/api/3`) and the Jira Software API (`/rest/agile/1.0`) with Node's own `fetch`, so it bundles no Atlassian library. The token is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-jira-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Jira**.

## Signing in

An Atlassian account's **email** and an **API token** made at id.atlassian.com → Security → API tokens (a token without scopes; scoped tokens go through a different address that this version does not use). The data is read as that account, so it sees the projects and issues it can browse.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site | | `rosetta` or `rosetta.atlassian.net` (a link to the site works too). |
| Email, API token | | As above. |
| Projects | all | Project keys for issues, comments and worklogs. Keys the account cannot browse are named by the check and left out. |
| Start date | all | Issues and worklogs changed on or after this day. |
| Read sprints | on | Sprints of every scrum board (Jira Software). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| issues | id | updated | Key, project, type, parent, summary, status and its category, priority, resolution, people (account ids), labels, components, fix versions, dates, time tracking, the description (Atlassian document format, as JSON) and every custom field with a value in `custom_fields` (JSON). |
| issue_comments | id | issue_updated | Each issue's comments (body as JSON); read again whenever their issue changes. |
| worklogs | id | updated | From the worklog change list, fetched 1,000 at a time. |
| projects | id | full refresh | |
| users | account_id | full refresh | Email only where the user's privacy settings show it. |
| sprints | id | full refresh | A sprint on two boards is kept once. |

Issues are read with `ORDER BY updated ASC`, so a checkpoint is saved every 500 issues. JQL takes a time to the minute in the signed-in user's time zone; an incremental read asks for issues updated at or after the saved time's minute, so the issues of that minute are read again and kept once by `id`. Worklog pages start a millisecond before the last one ended, and worklogs already read are skipped, so none is lost when several share a time.

## Limits

- Deleted issues and comments are not returned by the API, so they stay in the destination until a full refresh.
- Jira's 429 answers are waited out and retried.
- The changelog (issue history), attachments' files, versions, filters, dashboards and Jira Service Management requests are not read in this version.
- Worklogs updated in the last minute are not in Jira's change list yet; they come on the next sync.

## Tests

- `npm test`: times and the JQL minute in different zones, the site address, issue rows, a project filter (unknown keys left out of the JQL, worklogs kept by their issue's project), and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/jiraApi.js`: myself, the JQL search with `nextPageToken`, comments cut at 20 with the rest from the issue, the worklog change list and list, projects, users, boards and sprints, in the documented shape, with one 429) through the Inlet core into a DuckDB warehouse: sign-in, a refused token, discover, a first sync (1,706 records), then 6 new issues, 4 changed, a new comment, 10 worklogs logged and 2 edited, and an incremental sync (104 records). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Jira site yet.** The recorded data follows Atlassian's documentation; a real site may show fields or behaviour it does not.
