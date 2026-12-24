# Inlet source: Copper

A **Copper** source for [Rosetta Inlet](../core): reads people, companies, leads, opportunities, projects, tasks, activities, users, pipelines, pipeline stages, custom field definitions, customer sources and loss reasons of a [Copper](https://www.copper.com) CRM account through Copper's **Developer API v1** (`https://api.copper.com/developer_api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Copper's API reference, in the shape it documents. This source has **not been run against a real Copper account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-copper-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Copper**, and fill in the form.

## Signing in

Copper takes an **API key** together with the **email address of the user who made it**. Every request sends the key as `X-PW-AccessToken`, the email as `X-PW-UserEmail` and `X-PW-Application: developer_api`, as Copper's API asks.

1. In Copper, open **Settings → Integrations → API Keys** (only Copper admins see it).
2. **Generate API Key**, give it a label (`Rosetta Inlet`), and copy the key.
3. Paste it into the form, with your own Copper sign-in email.

The key reads what its user can see, so an admin's key reads the whole account. The key is kept in Studio's keystore; the email is not a secret.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From Settings → Integrations → API Keys. Kept in Studio's keystore. |
| Email of the key's owner | required | The Copper user who made the key. Copper refuses the key with any other address. |
| Start date | none | Read people, companies, leads, opportunities, projects and tasks changed, and activities dated, on or after this day (YYYY-MM-DD). Empty for all history. |
| Hours to read again | `24` | Each incremental sync also reads records changed (and activities dated) this many hours before the saved cursor, because Copper's search can take a moment to show a change and activities are often logged after they happened. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `people` | `POST /people/search` | `id` | Incremental on `date_modified` (read newest first) |
| `companies` | `POST /companies/search` | `id` | Incremental on `date_modified` (read newest first) |
| `leads` | `POST /leads/search` | `id` | Incremental on `date_modified` |
| `opportunities` | `POST /opportunities/search` | `id` | Incremental on `date_modified` |
| `projects` | `POST /projects/search` | `id` | Incremental on `date_modified` |
| `tasks` | `POST /tasks/search` | `id` | Incremental on `date_modified` |
| `activities` | `POST /activities/search` | `id` | Incremental on `activity_date` |
| `users` | `POST /users/search` | `id` | Full refresh |
| `pipelines` | `GET /pipelines` | `id` | Full refresh |
| `pipeline_stages` | `GET /pipelines` | `id` | Full refresh |
| `custom_field_definitions` | `GET /custom_field_definitions` | `id` | Full refresh |
| `customer_sources` | `GET /customer_sources` | `id` | Full refresh |
| `loss_reasons` | `GET /loss_reasons` | `id` | Full refresh |

- Copper's lists are searches: a `POST` with a JSON body, read 200 to a page (`page_size=200`, `page_number=1, 2, ...`) until a page comes back short. The lookups (pipelines, custom field definitions, customer sources, loss reasons) come whole in one answer.
- **Leads**, **opportunities**, **projects** and **tasks** are asked for with Copper's filter, `minimum_modified_date=<cursor less Hours to read again>` (Unix seconds), oldest change first (`sort_by=date_modified`, `sort_direction=asc`). Leads are asked for with `include_converted_leads=true`, so a lead that becomes a person and an opportunity is still read, with its `converted_*` IDs.
- **People** and **companies** have no modified-date filter in Copper's reference, so they are read most recently changed first (`sort_by=date_modified`, `sort_direction=desc`), and reading stops at the first page that reaches back past the start (the saved cursor less **Hours to read again**, or the start date); older records on that page are not kept.
- **Activities** (notes, calls, meetings and the system's own entries) are asked for with `minimum_activity_date=<start>`. Copper filters activities on when they happened, not on when they last changed, so an activity logged more than **Hours to read again** after its date, or edited later, is read again only on a full refresh.
- `pipeline_stages` has one row per stage of each pipeline, with its `pipeline_id`; `pipelines` keeps the stages as JSON too.
- Copper times are Unix seconds; they are written as timestamps with a time zone. `close_date` of an opportunity is kept as Copper writes it (for example `1/15/2026`). Custom field values are a JSON list of `{ custom_field_definition_id, value }`, to be read with `custom_field_definitions`. People also get their first `email`; addresses, phone numbers, socials, websites and tags are JSON.
- Copper's searches return at most the first 100,000 records of a query: a first sync of more than that in one stream stops early. Set a later start date for the history.
- Copper allows 180 requests a minute; rate limits (HTTP 429) are waited out and retried.
- Left out for now: activity types and custom activity types, contact types, lead statuses, tags, connections between records, field layouts, files and webhooks.

## Tests

- `npm test`: the config has no problems, sign-in headers, error texts, the `minimum_modified_date` filter and order, converted leads, the newest-first stop for people and companies and start filtering, the activity filter, row mapping (Unix times, first email, related resources, activity parent and type, pipeline stages), **Test source** (signed in, a refused key, a wrong email, an empty key, no email, a key that may not read), the recorded API's own rules, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 450 people, 180 companies, 260 leads with converted ones, 320 opportunities, 40 projects, 230 tasks, 500 activities, 12 users, 2 pipelines with 7 stages and the lookups, with `page_number` paging, filters and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,865 rows over 13 streams), new and changed people, companies, leads, opportunities, projects and tasks, new activities and a new user, and an incremental sync (30 rows in the incremental streams; the rest, 35 rows, read whole). 18 tests, none skipped. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Copper's own API reference (Developer API v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Copper account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
