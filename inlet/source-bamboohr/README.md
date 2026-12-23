# Inlet source: BambooHR

A **BambooHR** source for [Rosetta Inlet](../core): reads employees, employee changes, job information, employment status and compensation history, time off requests, users and fields of a BambooHR company, and, when asked, its job openings and job applications, through BambooHR's **API v1** (`https://{companyDomain}.bamboohr.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the format cannot say: BambooHR's changed table data is keyed by employee ID, so a hook turns it into rows that carry the employee ID; it also reads BambooHR's empty date `0000-00-00` as no date and keeps IDs as text. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from BambooHR's API documentation, in the shape it documents. This source has **not been run against a real BambooHR company yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bamboohr-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → BambooHR**, and fill in the form.

## Signing in

An API key, sent as the user name of HTTP Basic sign-in (the password can be anything; the source sends `x`), as BambooHR's API asks. Requests run with the permissions of the user who owns the key.

1. Sign in to BambooHR as a user who may see what you want to read (an admin sees everything, including compensation).
2. Click your name in the lower-left corner of any page and pick **API Keys**. (The item is there only when your access level allows API keys.)
3. **Add New Key**, give it a name, and copy the key; BambooHR shows it once.
4. Paste it into the form, and type the company domain (the first part of the address, `acme` for `acme.bamboohr.com`).

The key is kept in Studio's keystore. Fields the key's user may not read come as null, and their names are listed in `employees.restricted_fields`. BambooHR locks a key for a while after it is used wrongly many times (HTTP 403).

## Settings

| Field | Default | Notes |
|---|---|---|
| Company domain | required | The first part of your BambooHR address: `acme` for `acme.bamboohr.com`. The whole address works too. |
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read only employee changes, the table rows of employees changed, and time off requests updated on or after this day (YYYY-MM-DD). Empty for all history. With a start date, the tables hold only the rows of employees changed since then. |
| Read applicant tracking | off | Also read job openings and job applications (BambooHR's hiring module). The key's user needs access to hiring; leave it off if your company does not use it, or the sync stops at a 403. |
| Minutes to read again | `10` | Each incremental sync also reads changes made this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `employees` | `GET /employees` | `employee_id` | full refresh |
| `employee_changes` | `GET /employees/changed?since=` | `employee_id` | incremental, `last_changed` |
| `job_info` | `GET /employees/changed/tables/jobInfo?since=` (first: `/employees/all/tables/jobInfo`) | `employee_id`, `id` | incremental, `last_changed` |
| `employment_status` | the same for `employmentStatus` | `employee_id`, `id` | incremental, `last_changed` |
| `compensation` | the same for `compensation` | `employee_id`, `id` | incremental, `last_changed` |
| `time_off_requests` | `GET /time_off/requests?updatedSince=` | `id` | incremental, `updated` |
| `users` | `GET /meta/users` | `id` | full refresh |
| `fields` | `GET /meta/fields` | `id` | full refresh |
| `job_openings` (applicant tracking) | `GET /applicant_tracking/jobs?statusGroups=ALL` | `id` | full refresh |
| `job_applications` (applicant tracking) | `GET /applicant_tracking/applications` | `id` | full refresh |

- **Employees** is BambooHR's employee list, 500 to a page (`page[limit]`, following `meta.page.nextCursor` as `page[after]`), with name, job title, status, work email and phones, hire and termination dates, department, division, location and manager (`fields=` asks for them). BambooHR's list has no filter on change time, so it is read whole each sync.
- **Employee changes** is BambooHR's list of employees inserted, updated or deleted since a time, one row per employee with its last change; a deleted employee shows here as `action = Deleted` (it leaves the employee list), so deletions reach the warehouse. BambooHR also counts changes such as a future-dated row taking effect, so an employee can show as changed with no visible change.
- **Job information, employment status and compensation** are BambooHR's history tables: one row per change, with the date it takes effect. The first sync without a start date reads every row (`/employees/all/tables/...`); after that, each sync asks for the rows of employees changed since the saved cursor, and BambooHR sends **all** the rows of each such employee, which replace the old ones by key. `last_changed` is when BambooHR last saw a change to the employee (on the first full read, the time of that sync). Compensation `rate` is JSON as BambooHR sends it (an amount with its currency).
- **Time off requests** come oldest change first (`updatedSince`, which includes the time given); the type, status and amount are flattened into columns and the days into `dates` (JSON).
- **Users** are BambooHR's user accounts (`employee_id` empty when a user has no employee record); **fields** is the company's field list, with each field's API alias.
- **Job applications** follow `nextPageUrl` until `paginationComplete`; applicant and job names are flattened into columns.
- IDs are text throughout, so employee IDs join across streams. Dates are dates, times are timestamps with a time zone; `0000-00-00` is no date.
- Rate limits (HTTP 429 with `Retry-After`) and 503 answers are waited out and retried.
- Left out for now: the other history tables (bonus, commission, education, emergency contacts, custom tables), who's out, time off balances and policies, benefits, goals, time tracking, training, files and reports, and the API v1.2/v2 endpoints such as datasets.

## Tests

- `npm test`: the config has no problems, the company domain typed either way, sign-in, the `tableRows`, `day` and `text` hooks, the table paths with and without a cursor, the `since` times, rows, the applicant tracking switch, **Test source** on a missing company, a forbidden key and a bad domain (and the `accept: application/json` header BambooHR needs), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 600 employees (30 inactive) and 4 already deleted, 800 job rows, 630 employment status rows, 750 compensation rows, 400 time off requests, 30 users, 40 fields, 12 job openings and 230 applications, and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,096 rows over 10 streams), two hires, a promotion, a termination, a deletion, new and approved time off, and a second sync (943 rows, of which 26 incremental). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from BambooHR's own API documentation, in the shape it documents; it was not captured from a real account.
- **Not tested against a real BambooHR company yet**, and not yet run in the desktop app. A run with a real company may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
