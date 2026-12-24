# Inlet source: FreshBooks

A **FreshBooks** source for [Rosetta Inlet](../core): reads clients, invoices, payments, expenses, items, taxes, estimates, credit notes, other income, bills, projects, time entries, team members and services of a FreshBooks business through the **FreshBooks API** (`https://api.freshbooks.com`: the accounting API, and the projects, time tracking, team and services APIs).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the OAuth sign-in and FreshBooks' times. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from FreshBooks' API reference (www.freshbooks.com/api), in the shape it documents. This source has **not been run against a real FreshBooks account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshbooks-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → FreshBooks**, and fill in the form.

## Signing in

FreshBooks' API takes OAuth 2 bearer tokens only. Two ways, picked with **Sign in with**:

- `oauth` (best for a sync that runs for months):
  1. Make an app on the FreshBooks developer page (**my.freshbooks.com/#/developer**). You get a **client ID** and **client secret**; give it a **redirect URI** (it must be `https`; a placeholder such as `https://localhost/oauth` works if you have none) and the read scopes of what you sync: `user:profile:read` (for **Test source**), `user:clients:read`, `user:invoices:read`, `user:payments:read`, `user:expenses:read`, `user:billable_items:read`, `user:taxes:read`, `user:estimates:read`, `user:credit_notes:read`, `user:other_income:read`, `user:bills:read`, `user:projects:read`, `user:time_entries:read`, `user:teams:read` and `user:business:read`, as the developer page names them.
  2. Open the app's authorization URL from the developer page in a browser, sign in and allow the app. FreshBooks sends you to the redirect URI with `?code=…` in the address.
  3. Trade the code for tokens: `POST https://api.freshbooks.com/auth/oauth/token` with `grant_type=authorization_code`, `client_id`, `client_secret`, `code` and `redirect_uri`. The answer has an `access_token` and a `refresh_token`.
  4. Paste the client ID, client secret, redirect URI and refresh token into the form. Access tokens last 12 hours; the sign-in hook gets a new one from the refresh token when it needs one. FreshBooks refresh tokens are **one-time-use**: each new access token comes with a new refresh token, and the old one stops working at once. The hook keeps the newest in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.
- `access_token`: paste a bearer token as it is (it stops working after 12 hours).

Then the two IDs of the business to read:

- **Account ID** (letters and digits, like `zDmNq`): the accounting API's ID, for invoices, clients and the other accounting records.
- **Business ID** (a number, like `77128`): for projects, time entries, team members and services.

You do not need to look them up first: **Test source** asks FreshBooks who you are (`GET /auth/api/v1/users/me`) and, when the IDs are missing or wrong, lists every business you can sign in to with its account ID and business ID. With only one of the two, the source reads only that half (accounting records, or projects, time, team and services).

Secrets (client secret, refresh token, access token) are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | `oauth` | `oauth`: client ID, secret, redirect URI and refresh token of a FreshBooks app. `access_token`: a token you paste. |
| Client ID, Client secret, Redirect URI, Refresh token | none | OAuth only. |
| Access token | none | `access_token` only. |
| Account ID | none | For the accounting streams. **Test source** lists yours. |
| Business ID | none | For projects, time entries, team members and services. **Test source** lists yours. |
| Start date | none | Read clients, invoices, payments, expenses, items and projects changed on or after this day, and time entries started on or after it (YYYY-MM-DD). Empty for all history. |
| Every team member's time entries | on | On: everyone's time (`team=true`; needs an owner, admin or manager). Off: your own. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `clients` | `GET /accounting/account/<account ID>/users/clients` | `id` | Incremental on `updated` |
| `invoices` | `… /invoices/invoices` (with `include[]=lines`) | `id` | Incremental on `updated` |
| `payments` | `… /payments/payments` | `id` | Incremental on `updated` |
| `expenses` | `… /expenses/expenses` | `id` | Incremental on `updated` |
| `items` | `… /items/items` | `id` | Incremental on `updated` |
| `taxes` | `… /taxes/taxes` | `id` | Full refresh |
| `estimates` | `… /estimates/estimates` (with `include[]=lines`) | `id` | Full refresh |
| `credit_notes` | `… /credit_notes/credit_notes` | `id` | Full refresh |
| `other_incomes` | `… /other_incomes/other_incomes` | `incomeid` | Full refresh |
| `bills` | `… /bills/bills` | `id` | Full refresh |
| `projects` | `GET /projects/business/<business ID>/projects` | `id` | Incremental on `updated_at` |
| `time_entries` | `GET /timetracking/business/<business ID>/time_entries` | `id` | Full refresh |
| `team_members` | `GET /auth/api/v1/businesses/<business ID>/team_members` | `uuid` | Full refresh |
| `services` | `GET /comments/business/<business ID>/services` | `id` | Full refresh |

- **Paging**: every list is read with `page` and `per_page=100` (FreshBooks' most) until the last page the answer reports (`pages` in the accounting answers and in `meta` for projects, time entries and services; for team members, until `page × per_page` reaches `total`).
- **Incremental accounting lists**: FreshBooks filters them by the day of the last change (`search[updated_min]`, `YYYY-MM-DD`, inclusive), so each sync asks from the day before the saved cursor and keeps the records changed at or after the cursor; the record at the cursor is read again each time. Estimates, credit notes, other income and bills have no such filter in the reference (credit notes have no time of last change at all), and taxes are few, so they are read whole each sync.
- **Projects** are asked for with `updated_since` (UTC, to the second). **Time entries** have a filter on the time of last change, but no field that says it, so there is nothing to keep as a cursor: they are read whole (from the start date, by `started_from`).
- **Times**: FreshBooks' own SDK documents that the accounting resources give their times without a zone, in US/Eastern time (`2021-04-16 10:31:59`); the hook reads them in America/New_York, daylight saving time included, and writes them in UTC. Projects', time entries' and team members' times are read as UTC, as their filters are documented. Days (`create_date`, `date`, `due_date` ...) stay days.
- **Money** (`amount`, `paid`, `outstanding`, tax amounts, unit costs) comes as `{ amount: "104.50", code: "USD" }` and is written as a number, with the currency in `currency_code`. Invoice and estimate line items, bill lines and bill payments, project services and other income taxes are JSON.
- `vis_state` says whether a record is active (0), deleted (1) or archived (2); records are read whichever it is, as the lists give them.
- Rate limits (HTTP 429; FreshBooks limits requests in a short period, with no daily limit) are waited out with the server's `Retry-After` when there is one, and 5xx answers retried.
- Left out for now: invoice profiles (recurring invoices), expense categories, journal entries and the other accounting reports, bill vendors and bill payments as their own tables, project tasks (legacy), service rates, retainers, comments and notes, staff of FreshBooks Classic, and webhooks.

## Tests

- `npm test`: the config has no problems, the account and business IDs, both sign-ins and their settings problems, the sign-in hook (the token request with the redirect URI, the one-time-use refresh token replaced, kept in the keystore and used next time), US/Eastern and UTC times (around a daylight saving change too), error texts, which streams need which ID, the `search[updated_min]` filter and record filter, paging, the projects and time entry filters, row mapping, **Test source** (a pasted token, missing and wrong IDs listing the right ones, a refused token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: FreshBooks' token endpoint and identity, 260 clients, 940 invoices, 610 payments, 450 expenses, 130 items (340 of them last changed before the start date), 6 taxes, 210 estimates, 45 credit notes, 75 other income entries, 160 bills, 120 projects (20 changed before the start date), 1,400 time entries (200 started before it), 12 team members and 18 services, several pages per list, with one 429) through the Inlet core into a DuckDB warehouse: check, refused refresh token, discover, a first sync (3,876 rows over 14 streams), new and changed clients, invoices, payments, an expense and a project, a new estimate, credit note, bill, team member and time entries, and an incremental sync (19 rows in the six incremental streams; the rest read whole, 1,752 rows in all). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from FreshBooks' own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real FreshBooks account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
