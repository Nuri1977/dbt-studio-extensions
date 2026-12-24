# Inlet source: Snyk

A **Snyk** source for [Rosetta Inlet](../core): reads organizations, groups, projects, targets, issues, organization memberships and container images of the Snyk organizations an API token can read through the **Snyk REST API (`https://api.snyk.io/rest`, or the EU and AU hosts)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Snyk's API reference, in the shape it documents. This source has **not been run against a real Snyk tenant yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-snyk-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Snyk**, and fill in the form.

## Signing in

1. Pick your **region**: US (`app.snyk.io`), EU (`app.eu.snyk.io`) or AU (`app.au.snyk.io`). Tokens work only in their own region.
2. Best: a **service account** token with a read-only role (**Settings → Service accounts**, at group or organization level). Your personal token (**Account settings → Auth Token**) works too and reads what you can read.
3. Paste it in **API token**. It is sent as `Authorization: token <token>`; a token pasted with the word token or Bearer in front is accepted.

**Test source** reads the token's user (`GET /self`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Region | `us` | Where your Snyk tenant lives, as in the address you sign in at: app.snyk.io (US, the default), app.eu.snyk.io (EU) or app.au.snyk.io (AU). Tokens work only in their own region. |
| API token | required | A Snyk API token: a service account token (Settings → Service accounts, best with a read-only role) or your personal token (Account settings → Auth Token). Sent as Authorization: token <token>. |
| Organization IDs | none | Only read these organizations (IDs, comma separated; Settings → General shows the ID). Empty for every organization the token can read. |
| Start date | none | Read issues changed from this day (YYYY-MM-DD). Empty for every issue. The other streams are always read whole. |
| API version | `2024-10-15` | The Snyk REST API version sent with every request (YYYY-MM-DD). Leave the default unless Snyk retires it. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `orgs` | `GET /orgs` | `id` | Full refresh |
| `groups` | `GET /groups` | `id` | Full refresh |
| `projects` | `GET /orgs/{id}/projects` | `id` | Full refresh |
| `targets` | `GET /orgs/{id}/targets` | `id` | Full refresh |
| `issues` | `GET /orgs/{id}/issues` | `id` | Incremental on `updated_at` |
| `org_memberships` | `GET /orgs/{id}/memberships` | `org_id`, `id` | Full refresh |
| `container_images` | `GET /orgs/{id}/container_images` | `org_id`, `id` | Full refresh |

- Every request carries the REST API `version` (default `2024-10-15`, changeable in the settings).
- Lists are in JSON:API shape, 100 a page, paged by each answer's `links.next` (Snyk's cursor, `starting_after`).
- Projects, targets, issues, memberships and container images are read for each organization (or only the organization IDs you list).
- Issues are asked for with `updated_after` (the saved cursor less an hour, or the start date); without a start date the first sync reads every issue.
- Left out for now: SBOMs, test results and dependency graphs, audit logs, collections, the v1 API's reporting endpoints.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (2,097 rows over 7 streams), new and changed data, and an incremental sync (306 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Snyk's own API reference, in the shape it documents; it was not captured from a real tenant.
- **Not tested against a real Snyk tenant yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
