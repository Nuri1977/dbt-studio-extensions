# Inlet source: Close

A **Close** source for [Rosetta Inlet](../core): reads leads, contacts, opportunities, activities, tasks, users, pipelines, lead statuses and opportunity statuses of a [Close](https://close.com) CRM organization through Close's **REST API v1** (`https://api.close.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the format cannot say: Close returns each custom field as its own top-level key (`custom.cf_<id>`), different in every organization, so a template hook gathers them into one JSON column. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Close's API reference, in the shape it documents. This source has **not been run against a real Close account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-close-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Close**, and fill in the form.

## Signing in

Close takes an **API key**, sent as the user name of HTTP Basic sign-in with an empty password, as Close's API asks.

1. In Close, open **Settings → Developer → API Keys** (your role needs the *Manage own API keys* permission).
2. **+ New API Key**, give it a name (`Rosetta Inlet`), and copy the key.
3. Paste it into the form.

The key reads what its user can see: make it as a user who may view all leads (contacts need the *View All Leads* permission). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From Settings → Developer → API Keys. Kept in Studio's keystore. |
| Start date | none | Read leads, opportunities and tasks changed, and activities made, on or after this day (YYYY-MM-DD). Empty for all history. |
| Hours to read again | `24` | Each incremental sync also reads records changed this many hours before the saved cursor, because Close's lists come from a search index that can take a moment to show a change. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `leads` | `GET /lead/` | `id` | Incremental on `date_updated` (read newest first) |
| `contacts` | `GET /contact/` | `id` | Full refresh |
| `opportunities` | `GET /opportunity/` | `id` | Incremental on `date_updated` |
| `activities` | `GET /activity/` | `id` | Incremental on `date_created` |
| `tasks` | `GET /task/` | `id` | Incremental on `date_updated` |
| `users` | `GET /user/` | `id` | Full refresh |
| `pipelines` | `GET /pipeline/` | `id` | Full refresh |
| `lead_statuses` | `GET /status/lead/` | `id` | Full refresh |
| `opportunity_statuses` | `GET /status/opportunity/` | `id` | Full refresh |

- Lists are read 100 to a page (`_limit=100`, `_skip=0, 100, ...`) until `has_more` is false. Pipelines and statuses come whole in one answer.
- **Opportunities** and **tasks** are asked for with Close's filter, `date_updated__gte=<cursor less Hours to read again>`, oldest change first (`_order_by=date_updated`). Tasks are asked for of every kind (`_type=all`; Close lists only lead tasks without it).
- **Leads** take no date filter and come most recently updated first, so reading stops at the first page that reaches back past the start (the saved cursor less **Hours to read again**, or the start date); older leads on that page are not kept.
- **Activities** (notes, calls, emails, meetings, SMS, status changes and the rest) are asked for with `date_created__gte=<start>` and `date_created__lt=<when the sync started>`, so the list does not move while it is read. Close filters activities on when they came into Close, not on when they last changed, so a note or call edited later is read again only on a full refresh. The fields of each activity's type are kept whole in the `details` JSON column; the common ones are columns.
- **Contacts** have no date filter and come newest first, so they are read whole on every sync.
- Close's `_skip` stops at 35,000 for some organizations: a first sync of more than 35,000 leads, contacts or activities (or of opportunities or tasks changed since the start date) stops there with Close's error. Set a later start date, or use Close's exports for the history.
- Custom field values of leads, contacts and opportunities are a JSON object in `custom_fields`, keyed by custom field ID (`cf_...`); null when a record has none. Leads also get `contact_count` and `opportunity_count`; contacts their first `email` and `phone`, with all of them in JSON. Money is in cents, as Close sends it. Times are timestamps with a time zone; `date_won` is a date.
- Rate limits (HTTP 429) are waited out with Close's `retry-after` and retried.
- Left out for now: custom field and custom activity definitions, Smart Views, sequences and their subscriptions, email templates, the event log, phone numbers, groups, memberships and roles, and lead addresses beyond the JSON column.

## Tests

- `npm test`: the config has no problems, Basic sign-in with an empty password, error texts, the custom field hook, the `date_updated__gte` filter and order, tasks of every kind, the newest-first stop for leads and start filtering, the activity window, row mapping, **Test source** (signed in, a refused key, an empty key, an inactive key and a missing scope), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 230 leads, 345 contacts, 150 opportunities, 420 activities of six kinds, 130 tasks of five kinds, 9 users, 2 pipelines and their statuses, with `_skip` paging, filters, custom fields and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,228 rows over 9 streams), new and changed leads, opportunities and tasks, new activities, a new contact and user, and an incremental sync (18 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Close's own API reference (REST API v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Close account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
