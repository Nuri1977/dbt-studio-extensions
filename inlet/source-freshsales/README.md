# Inlet source: Freshsales

A **Freshsales** (Freshworks CRM) source for [Rosetta Inlet](../core): reads contacts, accounts, deals, sales activities, tasks, appointments, users, deal pipelines and stages, and saved views of a Freshsales account through the **Freshsales REST API** (`https://<bundle alias>.myfreshworks.com/crm/sales/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Freshsales' API reference, in the shape it documents. This source has **not been run against a real Freshsales account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshsales-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Freshsales**, and fill in the form.

## Signing in

Freshsales takes an **API key**, sent as `Authorization: Token token=<key>`.

1. In Freshsales, click your profile picture → **Settings** → **API settings**.
2. Copy **Your API key**, and note the **Bundle alias** shown on the same page (the first part of your address: `acme` for `acme.myfreshworks.com`).
3. In the form, type the bundle alias (or paste your Freshsales address) and the API key.

The key reads what your own user may see in Freshsales: use the key of a user who can see every contact, account and deal (an account admin) to read them all. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Bundle alias or domain | required | `acme` for `acme.myfreshworks.com`. The whole address works too. An older account at `acme.freshsales.io` works as well (its API has no `/crm/sales` in the address). |
| API key | required | From Personal settings → API settings. Kept in Studio's keystore. |
| Start date | none | Read contacts, accounts and deals changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Contacts view ID | All Contacts | Read contacts through this saved view (the number at the end of the view's address) instead of the built-in **All Contacts**. |
| Accounts view ID | All Accounts | The same for accounts. |
| Deals view ID | All Deals | The same for deals. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `views` | `GET /api/{contacts,sales_accounts,deals}/filters` | `entity`, `id` | Full refresh |
| `contacts` | `GET /api/contacts/view/{view id}` | `id` | Incremental on `updated_at` |
| `sales_accounts` | `GET /api/sales_accounts/view/{view id}` | `id` | Incremental on `updated_at` |
| `deals` | `GET /api/deals/view/{view id}` | `id` | Incremental on `updated_at` |
| `sales_activities` | `GET /api/sales_activities` | `id` | Full refresh |
| `tasks` | `GET /api/tasks?filter=open` and `filter=completed` | `id` | Full refresh |
| `appointments` | `GET /api/appointments?filter=open` and `filter=completed` | `id` | Full refresh |
| `users` | `GET /api/selector/owners` | `id` | Full refresh |
| `deal_pipelines` | `GET /api/selector/deal_pipelines` | `id` | Full refresh |
| `deal_stages` | `GET /api/selector/deal_pipelines/{id}/deal_stages` | `id` | Full refresh |

- Freshsales lists contacts, accounts and deals only through saved views. The view IDs differ from account to account, so each sync first reads the views (`/filters`) and picks **All Contacts**, **All Accounts** and **All Deals** by name, or the view whose ID is set in the form. The views are also a table of their own (`views`, with `entity` saying whose view it is).
- Contacts, accounts and deals are asked for newest change first (`sort=updated_at&sort_type=desc`, 100 to a page with `per_page=100`), and reading stops at the first page that reaches back past the start (the saved cursor, or the start date); older rows are not kept. Freshsales has no "changed since" filter on views, so this is how only the changes are read. A record changed while a sync pages through the list can move to an earlier page; it is then read on the next sync.
- Lists are paged with `page` (from 1) until the page given by `meta.total_pages`, or until an empty page where Freshsales gives only `meta.total`.
- Tasks are read with both of the API's filters (open and completed); appointments with open (upcoming) and completed (past). Freshsales' tasks list has the tasks of the user whose key is used.
- Custom fields are kept as JSON (`custom_field`, keyed by their API name `cf_...`), and so are a contact's emails. Times are timestamps with a time zone (Freshsales writes them in the account's own offset, such as `+05:30`); `expected_close` and `closed_date` are dates.
- Freshsales allows 1000 API requests an hour for an account (all its users and apps together). Answers 429 are waited out (with the server's Retry-After) and retried.
- Deleted records are not read (the API lists only current ones); a full refresh drops them.
- Left out for now: leads (the older lead module), notes, documents, products and CPQ, phone calls and emails, territories, lifecycle stages and other dropdown choices, and the filtered-search API.

## Tests

- `npm test`: the config has no problems, the domain setting (alias, domain, address, classic freshsales.io), the `Token token=` sign-in, error texts, view picking (All views by name, or a view ID), newest-first stops and start filtering, paging, row mapping, **Test source** (signed in, a refused key, no account at the address, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 260 contacts, 120 accounts, 180 deals, 140 sales activities, 105 tasks, 42 appointments, 6 users, 2 pipelines with 9 stages and 10 views, with paging, times at +05:30 and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (829 rows over 10 streams), new and changed contacts, accounts and deals, a new task and activity, an appointment held, and an incremental sync (9 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Freshsales' own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Freshsales account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
