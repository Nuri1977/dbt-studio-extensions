# Inlet source: Marketo

A **Marketo** source for [Rosetta Inlet](../core): reads leads, activities, activity types, programs, smart campaigns, static lists and their members, emails and email templates of an Adobe Marketo Engage instance through the **Marketo REST API** (`https://<Munchkin ID>.mktorest.com/rest`), with the Lead Database, Bulk Extract and Asset APIs.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a sign-in hook and read hooks in [hooks.js](hooks.js) (see the notes for why). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written from Adobe's Marketo REST API documentation, in the shape it documents. This source has **not been run against a real Marketo instance yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-marketo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Marketo**, and fill in the form.

## Signing in

A **custom service** in LaunchPoint, owned by an **API-only user**, gets an access token with the OAuth 2.0 client credentials grant (`GET https://<Munchkin ID>.mktorest.com/identity/oauth/token?grant_type=client_credentials&client_id=…&client_secret=…`). The token lasts an hour; it is sent as `Authorization: Bearer` (never in the address) and renewed when it runs out or Marketo answers 601 or 602. A Marketo admin sets this up once:

1. **Admin → Users & Roles → Roles → New Role**: name it (for example `Rosetta Inlet API`) and, under **Access API**, tick only the read-only permissions: **Read-Only Lead**, **Read-Only Activity**, **Read-Only Assets** and **Read-Only Campaign**.
2. **Admin → Users & Roles → Users → Invite New User**: an email address, the new role, and tick **API Only**.
3. **Admin → Integration → LaunchPoint → New → New Service**: a display name, service **Custom**, and the API-only user from step 2.
4. In LaunchPoint, **View Details** on the new service: copy the **Client ID** and **Client Secret** into the form.
5. **Admin → Integration → Web Services**, the **REST API** section: copy the **Endpoint** (`https://123-ABC-456.mktorest.com/rest`) into the form. The Munchkin account ID alone (`123-ABC-456`) works too.

The client secret is kept in Studio's keystore. If Admin → Web Services limits the IP addresses allowed to use the API, add the address Studio connects from, or Marketo answers 603 (*Access denied*).

## Settings

| Field | Default | Notes |
|---|---|---|
| REST API endpoint | required | As Admin → Web Services shows it, or the Munchkin account ID. |
| Client ID | required | Of the LaunchPoint custom service. |
| Client secret | required | Kept in Studio's keystore. |
| Start date | required | Read leads changed, and activities that happened, on or after this day (YYYY-MM-DD). Each 31 days of leads is one bulk export, so an early date makes the first sync long. |
| Find changed leads by | `updatedAt` | `updatedAt` reads leads changed in each window; `createdAt` only new leads. Use `createdAt` only if Marketo refuses the `updatedAt` filter (error 1035), which some subscriptions do until Marketo Support turns it on. |
| More lead fields | none | Custom or other lead fields to read too, by their REST API names, separated by commas (Admin → Field Management → Export Field Names). They go into the `extra_fields` JSON column. |
| Activity type IDs | all | The activity types to read, by ID (see the `activity_types` stream). Empty for every type: one paging token and its pages per ten types, each sync. |
| Minutes to read again | `10` | Each incremental sync also reads what changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `leads` | Bulk lead export: `POST /bulk/v1/leads/export/create.json`, enqueue, status, `file.json` | `id` | Incremental on `updated_at` |
| `activity_types` | `GET /rest/v1/activities/types.json` | `id` | Full refresh |
| `activities` | `GET /rest/v1/activities/pagingtoken.json?sinceDatetime=…`, then `GET /rest/v1/activities.json` | `marketo_guid` | Incremental on `activity_date` |
| `programs` | `GET /rest/asset/v1/programs.json` | `id` | Incremental on `updated_at` |
| `smart_campaigns` | `GET /rest/asset/v1/smartCampaigns.json` | `id` | Incremental on `updated_at` |
| `static_lists` | `GET /rest/asset/v1/staticLists.json` | `id` | Full refresh |
| `static_list_members` | `GET /rest/v1/lists/{id}/leads.json` | `list_id`, `lead_id` | Full refresh |
| `emails` | `GET /rest/asset/v1/emails.json` | `id` | Incremental on `updated_at` |
| `email_templates` | `GET /rest/asset/v1/emailTemplates.json` | `id` | Full refresh |

- **Leads** are read with Marketo's bulk lead export, one job per window of at most 31 days (Marketo's limit) from the start date (or the saved cursor less **Minutes to read again**) to now, filtered on `updatedAt` (or `createdAt`): create, enqueue, wait for *Completed* (Marketo updates the status once a minute, so that is how often it is asked), then download the CSV file. A window with no leads has no file to fetch. When the export queue is full (1029 *Too many jobs in queue*) the source waits a minute and tries again. Bulk exports count against the instance's daily export quota (500 MB, shared with other bulk exports; it resets at midnight US Central time). The standard lead fields are their own columns (only those the instance has are asked for, so a missing one stays empty); the fields under **More lead fields** go into `extra_fields`.
- **Activities** are read from a paging token for where the read starts (`sinceDatetime`), up to ten activity types per request (Marketo's limit) and 300 to a page, until `moreResult` is false (a page can be short and still have more). Each row has its type's name, and its attributes as JSON (`name: value`). The unique key is `marketoGUID`, which Marketo uses in place of the integer `id`.
- **Programs**, **smart campaigns** and **emails**: the first sync reads them all; an incremental sync asks only for those created or updated since the saved cursor less **Minutes to read again** (`earliestUpdatedAt`/`latestUpdatedAt`). **Static lists** and **email templates** are read whole each time. The Asset API's pages hold 200 (`offset`, `maxReturn`); an answer with no result (*No assets found*) ends the stream. Asset times, which Marketo writes as `2025-01-01T10:00:00Z+0000`, are read as UTC.
- **Static list members** are read for each static list in turn (id, email, first and last name, created and updated), 300 to a page with `nextPageToken`. Smart lists are not read.
- Marketo answers almost every error with HTTP 200 and `success: false`; the source turns those into errors. It waits and tries again on 606 (more than 100 calls in 20 seconds), 615 (more than 10 calls at once) and Marketo's temporary errors (502, 604, 608, 611); 603 (access denied) and 1035 (unsupported filter) stop with what to change; 607 (daily API quota) stops until the next sync.
- Email and template HTML content, forms, landing pages, program members, smart lists, custom objects, opportunities and companies are left out for now.
- Times are timestamps with a time zone.

## Tests

- `npm test`: the config has no problems, the endpoint (address or Munchkin ID), the sign-in hook, error texts, Asset API times and filter times, CSV parsing and typing, activity type IDs, errors inside HTTP 200 answers (new token on 602, waiting on 606, 603, 607, 1035), activities in groups of ten with paging tokens, lead exports per 31 days (queue full, failed jobs, unknown fields, createdAt), Asset API paging and update windows, list member paging, row mapping, **Test source** (signed in, a refused secret, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,600 leads (100 last changed in 2024), 3,050 activities of 12 types (50 in 2024), 250 programs, 230 smart campaigns, 12 static lists with 848 members, 210 emails and 15 email templates, with a 606 rate limit, an expired token and a full export queue on the way) through the Inlet core into a DuckDB warehouse: check, refused secret, discover, a first sync (6,077 rows over 9 streams), new and changed leads, new activities, changed programs, smart campaigns and emails, a new list and template, and an incremental sync (39 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Adobe's own Marketo REST API documentation, in the shape it documents; it was not captured from a real instance.
- **Not tested against a real Marketo instance yet**, and not yet run in the desktop app. A run with a real instance may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
