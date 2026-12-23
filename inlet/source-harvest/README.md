# Inlet source: Harvest

A **Harvest** source for [Rosetta Inlet](../core): reads time entries, expenses, invoices, estimates, projects, task assignments, clients, contacts, tasks and users of a Harvest account through the Harvest API v2 (`https://api.harvestapp.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Harvest's API v2 reference, in the shape it documents. This source has **not been run against a real Harvest account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-harvest-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Harvest**, and fill in the form.

## Signing in

A personal access token, sent as `Authorization: Bearer …`, with the account ID in the `Harvest-Account-Id` header, as Harvest's API asks. Every request also carries a `User-Agent` naming Rosetta Studio Inlet, which Harvest requires.

1. Sign in to Harvest ID at [id.getharvest.com](https://id.getharvest.com) as an **administrator** of the account (a token reads only what its user may see: a member sees only their own time and expenses).
2. Open **Developers** and choose **Create new personal access token**; give it a name.
3. Copy the **token** into the form, and the **Account ID** listed under it for the Harvest account to read (one token can list several accounts, Harvest and Forecast; pick the Harvest one).

The token is kept in Studio's keystore. Each connection reads one account.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | The number of the Harvest account, listed under the token at id.getharvest.com → Developers. |
| Personal access token | required | Kept in Studio's keystore. Make it as an administrator to read the whole account. |
| Start date | none | Read only records changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Minutes to read again | `5` | Each incremental sync also reads records changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `clients` | `GET /v2/clients` | `id` | Incremental on `updated_at` |
| `contacts` | `GET /v2/contacts` | `id` | Incremental on `updated_at` |
| `projects` | `GET /v2/projects` | `id` | Incremental on `updated_at` |
| `tasks` | `GET /v2/tasks` | `id` | Incremental on `updated_at` |
| `users` | `GET /v2/users` | `id` | Incremental on `updated_at` |
| `task_assignments` | `GET /v2/task_assignments` | `id` | Incremental on `updated_at` |
| `time_entries` | `GET /v2/time_entries` | `id` | Incremental on `updated_at` |
| `expenses` | `GET /v2/expenses` | `id` | Incremental on `updated_at` |
| `invoices` | `GET /v2/invoices` | `id` | Incremental on `updated_at` |
| `estimates` | `GET /v2/estimates` | `id` | Incremental on `updated_at` |

- Every list is read 2,000 to a page (`per_page=2000`, Harvest's largest), following the `links.next` address of each answer until it is null, as Harvest advises for its cursor-based paging.
- Each stream asks only for what changed since the saved cursor (`updated_since`, an ISO 8601 time in UTC, to the second), less **Minutes to read again**; on a first sync it starts at the start date, or reads everything. Rows read twice keep one copy by key.
- Nested objects come as ids and names beside the record: a time entry's `user_id`, `user_name`, `client_id`, `project_id`, `task_id`, `task_assignment_id`, `user_assignment_id`, `invoice_id` and `invoice_number`; a project's `client_id` and `client_name`; an expense's `expense_category_id`, `expense_category_name` and receipt's URL and file name. Invoice and estimate line items, payment options, project milestones and tags, user roles and a time entry's external reference are JSON.
- Times are timestamps with a time zone; `spent_date`, `issue_date`, `due_date`, `starts_on` and the like are dates. Amounts and rates are decimal numbers in the record's `currency`; `tax`, `tax2` and `discount` are percents. `started_time` and `ended_time` are text in the account's time format (12 or 24 hour). A user's `weekly_capacity` is in seconds.
- Rate limits (100 requests every 15 seconds; HTTP 429 with `Retry-After`) are waited out and retried.

## Limits

- Harvest's API has no list of deleted records, so a time entry, expense or other record deleted in Harvest stays in the warehouse as it was last read. A full refresh removes it.
- What the token reads depends on its user's role: a member's token reads only their own time entries and expenses, and may be refused some lists.
- Left out for now: user assignments, expense and invoice item categories, invoice payments and messages, estimate messages, roles, time off, the company settings and the Reports API (which has its own, lower rate limit). OAuth sign-in (Harvest's apps) is not offered; use a personal access token.

## Tests

- `npm test`: the config has no problems, the account ID, sign-in headers, `updated_since` and paging templates, row mapping, **Test source** (signed in, refused token, wrong account, missing account ID), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/harvestApi.js`: 60 clients (5 changed before the start date), 90 contacts, 120 projects, 25 tasks, 18 users, 400 task assignments, 4,500 time entries over three pages, 300 expenses, 240 invoices and 70 estimates, and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (5,818 rows over 10 streams), new and changed records, and an incremental sync (51 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Harvest's own API v2 reference, in the shape it documents; it was not captured from a real account. The exact text of Harvest's 401 and 403 answers was not in the reference and is a guess.
- **Not tested against a real Harvest account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
