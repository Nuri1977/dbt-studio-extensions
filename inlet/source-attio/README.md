# Inlet source: Attio

An **Attio** source for [Rosetta Inlet](../core): reads people, companies, deals, list entries, notes, tasks, workspace members, objects and lists of an [Attio](https://attio.com) workspace, and the records of any custom objects you name, through Attio's **REST API v2** (`https://api.attio.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Attio's API reference, in the shape it documents. This source has **not been run against a real Attio account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-attio-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Attio**, and fill in the form.

## Signing in

Attio takes an **access token**, sent as a Bearer token.

1. In Attio, open **Workspace settings → Developers** (you need to be a workspace admin).
2. **New access token**, give it a name (`Rosetta Inlet`), and give it read access to: records (`record_permission:read`), object configuration (`object_configuration:read`), list entries (`list_entry:read`), list configuration (`list_configuration:read`), notes (`note:read`), tasks (`task:read`) and user management (`user_management:read`).
3. Copy the token and paste it into the form.

**Test source** asks Attio who the token is (`GET /self`) and names the workspace. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | From Workspace settings → Developers. Kept in Studio's keystore. |
| Read deals | on | Read the deals object. Switch it off if deals are not turned on in your workspace, or Attio answers that the object is not found. |
| Custom objects | none | API slugs of custom objects to read into `custom_object_records`, separated by commas (for example `partners, investors`). |

There is no start date: Attio's API has no filter on when a record changed, so every stream is read whole on each sync, and a start date would only hide records.

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `workspace_members` | `GET /workspace_members` | `workspace_member_id` | Full refresh |
| `objects` | `GET /objects` | `object_id` | Full refresh |
| `lists` | `GET /lists` | `list_id` | Full refresh |
| `people` | `POST /objects/people/records/query` | `record_id` | Full refresh |
| `companies` | `POST /objects/companies/records/query` | `record_id` | Full refresh |
| `deals` | `POST /objects/deals/records/query` | `record_id` | Full refresh (when **Read deals** is on) |
| `list_entries` | `POST /lists/{list}/entries/query` | `entry_id` | Full refresh, every list |
| `notes` | `GET /notes` | `note_id` | Full refresh |
| `tasks` | `GET /tasks` | `task_id` | Full refresh |
| `custom_object_records` | `POST /objects/{slug}/records/query` | `object`, `record_id` | Full refresh (when **Custom objects** names any) |

- Records and list entries are read 500 to a page (`limit=500`, `offset=0, 500, ...` in the JSON body) until a page comes back short; notes 50 to a page (Attio's most) and tasks 500, oldest first (`sort=created_at:asc`), with `limit` and `offset` in the address. Members, objects and lists come whole.
- Attio keeps each attribute of a record as a list of values. The common attributes of people (name, first email, all emails, phone numbers, job title, company, LinkedIn, location), companies (name, domains, description, categories, employee range, estimated ARR, team) and deals (name, stage, value and currency, owner, company, people) are columns; **every** attribute's current values, custom ones included, are kept in the `values` JSON column, keyed by attribute slug. List entries keep the list's own attributes (stage, owner and so on) in `entry_values`.
- `list_entries` reads every list the token can see, with the list's ID and slug on each row.
- Attio has no "changed since" filter or sort on records, notes or tasks, so there is no incremental sync. Records are read without a sort, in Attio's own order; a record changed while a sync pages through may be read twice (only the first is kept) or, rarely, missed until the next sync.
- Times are timestamps with a time zone (Attio writes nanoseconds; they are kept to the millisecond).
- Rate limits (HTTP 429) are waited out until the time in Attio's `Retry-After` and retried. Attio limits the notes list to 10 requests a second.
- Left out for now: attribute definitions and select options, comments and threads, meetings and call recordings, webhooks, and the history of attribute values (only current values are read).

## Tests

- `npm test`: the config has no problems, Bearer sign-in, the custom object list, error texts, paging of records, entries, notes and tasks, deals switched off and custom objects switched on, row mapping of each attribute type, **Test source** (signed in, an unknown token, a refused token, missing scopes, a user token, an empty token), the recorded API's own rules, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,100 people, 640 companies, 120 deals, 567 entries in three lists, 130 notes, 75 tasks, 6 members, 6 objects and 30 records of a custom object, with `offset` paging and one 429 whose `Retry-After` is a date) through the Inlet core into a DuckDB warehouse: check, an unknown token, discover, a first sync (2,677 rows over 10 streams), a new member, person, deal, list entry, notes and task, a company renamed and a task completed, and a second sync (2,684 rows, every stream read whole). 18 tests, none skipped. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Attio's own API reference (REST API v2), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Attio account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
