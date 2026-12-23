# Inlet source: New Relic

A **New Relic** source for [Rosetta Inlet](../core): reads accounts, entities, dashboards, synthetic monitors, alert policies, NRQL alert conditions, issues, incidents, authentication domains and users of a New Relic account through **NerdGraph**, New Relic's GraphQL API (`https://api.newrelic.com/graphql`, or `https://api.eu.newrelic.com/graphql` for the EU region).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from New Relic's NerdGraph documentation, in the shape it documents. This source has **not been run against a real New Relic account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-new-relic-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → New Relic**, and fill in the form.

## Signing in

NerdGraph takes a New Relic **user key**, sent as the `API-Key` header. A user key reads what its user can see, so the best one belongs to a user with read-only access to the account.

1. In New Relic, open the user menu (bottom left) → **API keys**.
2. Click **Create a key**, pick key type **User**, give it a name (for example `Rosetta Inlet`) and save.
3. Copy the key (it starts with `NRAK-`).
4. In the form, pick the **region** your account lives in (US if you sign in at `one.newrelic.com`, EU at `one.eu.newrelic.com`), paste the key and type the **account ID** (user menu → **Administration** → **Access management** → **Accounts**, or the number after `accounts/` in your New Relic address).

License keys, browser keys and ingest keys (`NRAL`, `NRJS-`, `NRII-`) only send data in; they cannot read through NerdGraph, and **Test source** says so. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Data center region | `US` | US or EU. A key works only in its own region. |
| User key | required | A user key (`NRAK-`). Kept in Studio's keystore. |
| Account ID | required | The account to read. |
| Start date | none | Read issues and incidents from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Hours to read again | `24` | Each incremental sync also reads issues and incidents from this many hours before the saved cursor, so that ones acknowledged or closed after they opened are read again. |
| Entity search filter | none | Only read entities that match this entity search condition (for example `domain = 'APM'`); always kept to the account. |
| Read users | on | Also read `authentication_domains` and `users`. The key's user needs a role that may read users (Authentication domain manager, Organization manager, or the Admin group). |

## Streams

| Stream | NerdGraph field | Key | Sync |
|---|---|---|---|
| `accounts` | `actor.accounts` | `id` | Full refresh |
| `entities` | `actor.entitySearch` (`accountId = …`, plus the filter) | `guid` | Full refresh |
| `dashboards` | `actor.entitySearch` (`type = 'DASHBOARD'`) | `guid` | Full refresh |
| `synthetic_monitors` | `actor.entitySearch` (`domain = 'SYNTH' AND type = 'MONITOR'`) | `guid` | Full refresh |
| `alert_policies` | `account.alerts.policiesSearch` | `id` | Full refresh |
| `nrql_conditions` | `account.alerts.nrqlConditionsSearch` | `id` | Full refresh |
| `issues` | `account.aiIssues.issues` | `issue_id` | Incremental on `updated_at` |
| `incidents` | `account.aiIssues.incidents` | `incident_id` | Incremental on `updated_at` |
| `authentication_domains` | `organization.userManagement.authenticationDomains` | `id` | Full refresh |
| `users` | `authenticationDomains(id: …).users` | `id`, `authentication_domain_id` | Full refresh |

- Every list is read with NerdGraph's cursor paging: each answer has a `nextCursor`, sent back as `cursor` until it is empty. Entity search answers up to 200 entities a page, users up to 500.
- **Entities** are every entity of the account (applications, hosts, browser and mobile apps, service levels, dashboards, monitors ...), with their type, domain, alert severity, whether they report, and their tags (JSON, `{ key: value }`, or a list when a tag has several values). Entity search reaches every account the user can see, so each search is kept to the account ID.
- **Dashboards** include each page of a multi-page dashboard, as New Relic keeps a page as an entity of its own; `parent_guid` names the dashboard a page belongs to. **Synthetic monitors** have their type, URL, how often they run, and their latest status and success rate.
- **NRQL conditions** have their query, type, runbook and violation time limit; the signal settings and thresholds (terms) are JSON. Policies and conditions have no change time in NerdGraph, so they are read whole each sync.
- **Issues** and **incidents** are read a week at a time with a `timeWindow` (epoch milliseconds) from the start date, or from the saved cursor less **Hours to read again**, to the time the sync started; an issue or incident in more than one window is kept once. NerdGraph asks for the header `nerd-graph-unsafe-experimental-opt-in: AiIssues` on these queries, and the connector sends it. Times in epoch milliseconds (also when sent as text) become timestamps. An issue's title and description (lists of text in NerdGraph) are joined with `; `; entity GUIDs, names and types, accounts and incident IDs are JSON lists.
- **Users** are read for each authentication domain; `type` is the user type (Basic, Core or Full platform), `requested_user_type` the type a user has asked to be upgraded to, and `groups` the names of the user's groups (the first page of them). A user in two domains has a row for each.
- NerdGraph answers many errors with HTTP 200 and an `errors` list; the hook in `hooks.js` turns those into errors (a refused key or missing access as a settings problem). Rate limits (HTTP 429) are waited out and retried.
- Left out for now: NRQL query results and events, alert workflows and destinations, muting rules, service levels, workloads, golden metrics, synthetic monitor scripts and results, change tracking (deployments), groups and roles.

## Tests

- `npm test`: the config has no problems, the region and sign-in, settings problems (a missing key, a license, browser or ingest key, a missing account ID), the entity search account filter, cursor paging, the issue and incident `timeWindow` and look-back, the hooks, row mapping, **Test source** (signed in, an account the user cannot read, a key of another kind), registration (with and without users), and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2 accounts, 385 entities of which 20 are another account's, 40 dashboards and pages, 25 synthetic monitors, 130 alert policies, 260 NRQL conditions, 110 issues, 65 incidents, 2 authentication domains with 535 users, served from the GraphQL queries the connector sends, with errors inside HTTP 200 answers and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,522 rows over 10 streams), new and changed data (new and closed issues and incidents, a new policy and user), and an incremental sync (18 issues and 13 incidents: the last ones of the first sync again, within the 24 hours read again, and the new and changed ones; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from New Relic's own NerdGraph documentation (and the field names of New Relic's own Go client), in the shape it documents; it was not captured from a real account. Which issues a `timeWindow` selects is not stated in the docs; the recorded API returns those open at some time in the window.
- **Not tested against a real New Relic account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
