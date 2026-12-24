# Inlet source: LaunchDarkly

A **LaunchDarkly** source for [Rosetta Inlet](../core): reads projects, environments, feature flags, each flag's state in each environment, segments, metrics, account members, teams, custom roles, webhooks and the audit log of a LaunchDarkly account through the **LaunchDarkly REST API v2 (`https://<instance>/api/v2`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from LaunchDarkly's API reference, in the shape it documents. This source has **not been run against a real LaunchDarkly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-launchdarkly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → LaunchDarkly**, and fill in the form.

## Signing in

1. Pick your **instance**: `app.launchdarkly.com`, `app.eu.launchdarkly.com` (EU) or `app.launchdarkly.us` (federal).
2. In LaunchDarkly, **Account settings → Authorization → Create token**, with the **Reader** role (or a custom role that can read). Copy it at once; LaunchDarkly shows it only once.
3. Paste it in **Access token**. It is sent as the whole `Authorization` header, with no prefix, together with `LD-API-Version: 20240415`. SDK and mobile keys cannot read the REST API and are refused before any request.

**Test source** lists the projects the token can read (`GET /projects`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| LaunchDarkly instance | `app.launchdarkly.com` | Where your account lives, as in the address you sign in at: app.launchdarkly.com (commercial), app.eu.launchdarkly.com (EU) or app.launchdarkly.us (federal). Tokens work only on their own instance. |
| Access token | required | A personal or service access token (Account settings → Authorization → Create token), best a service token with the Reader role. SDK keys, mobile keys and client-side IDs cannot read the REST API. Sent as the Authorization header. |
| Project keys | none | Optional: read only these projects (their keys, separated by commas), and their environments, flags, segments and metrics. Empty for every project the token may read. |
| Start date | none | Read audit log entries from this day (YYYY-MM-DD). Empty for the last 90 days. The other streams are read whole on the first sync. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `projects` | `GET /projects` | `key` | Full refresh |
| `environments` | `GET /projects/{key}/environments` | `project_key`, `key` | Full refresh |
| `flags` | `GET /flags/{key}` | `project_key`, `key` | Full refresh |
| `flag_environments` | `GET /flags/{project_key}` | `project_key`, `environment_key`, `flag_key` | Full refresh |
| `segments` | `GET /segments/{project_key}/{key}` | `project_key`, `environment_key`, `key` | Incremental on `last_modified_date` |
| `metrics` | `GET /metrics/{key}` | `project_key`, `key` | Full refresh |
| `members` | `GET /members` | `id` | Full refresh |
| `teams` | `GET /teams` | `key` | Full refresh |
| `custom_roles` | `GET /roles` | `key` | Full refresh |
| `webhooks` | `GET /webhooks` | `id` | Full refresh |
| `audit_log` | `GET /auditlog` | `id` | Incremental on `date` |

- Lists are paged with `limit` and `offset`, following the `_links.next.href` of each answer.
- Environments, flags and metrics are read for each project; each flag's state (on, fallthrough, off variation, last change) for each environment, and segments for each environment.
- Segments are asked for newest change first (`sort=-lastModified`); an incremental sync stops paging once it reaches what was saved, less 5 minutes.
- The audit log is read in 30-day windows, newest first, 20 entries a page, paged back with `before` (Unix milliseconds); without a start date the last 90 days are read.
- Environment SDK keys, mobile keys and webhook secrets are never read into the warehouse.
- Left out for now: experiments and their results, flag statuses and evaluations, contexts, approval requests, code references, relay proxy configs.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,825 rows over 11 streams), new and changed data, and an incremental sync (659 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from LaunchDarkly's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real LaunchDarkly account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
