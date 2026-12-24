# Inlet source: Grafana

A **Grafana** source for [Rosetta Inlet](../core): reads the organization, dashboards, folders, library panels and annotations of a Grafana Cloud stack or self-hosted Grafana and, with an Admin service account, its users, teams, data sources, service accounts, alert rules, contact points and mute timings through the **Grafana HTTP API (`<your Grafana address>/api`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Grafana's API reference, in the shape it documents. This source has **not been run against a real Grafana Grafana yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-grafana-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Grafana**, and fill in the form.

## Signing in

1. Type your Grafana **address**, such as `https://mystack.grafana.net` for Grafana Cloud or `https://grafana.example.com/grafana` for a self-hosted Grafana under a sub-path.
2. In Grafana, **Administration → Users and access → Service accounts → Add service account**, give it the **Admin** role (or **Viewer** and switch off the Admin streams), then **Add service account token**.
3. Paste the token in **Service account token**. It is sent as `Authorization: Bearer <token>`.

**Test source** reads the token's organization (`GET /api/org`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Grafana address | required | The address you open Grafana at: your Grafana Cloud stack (https://<stack>.grafana.net) or your own server, with its sub-path if it has one (https://example.com/grafana). https:// is added when you leave it out. |
| Service account token | required | A token of a Grafana service account (Administration → Users and access → Service accounts → Add service account token), sent as a Bearer token. It reads what the service account's role may read; see the Admin streams setting. |
| Read Admin streams | `true` | Also read org users, teams, data sources, service accounts, alert rules, contact points and mute timings. They need a service account with the Admin role (or, on Grafana Cloud and Enterprise, a role with their read permissions). Switch off for a Viewer service account. |
| Start date | none | Read annotations from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Annotation type | `all` | Which annotations to read: all, only those people and tools added (annotation), or only alert state changes (alert). |
| Minutes to read again | `60` | Each incremental sync also reads annotations from this many minutes before the saved cursor, since an annotation can be added with a time a little in the past. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `organization` | `GET /api/org` | `id` | Full refresh |
| `org_users` | `GET /api/org/users` | `user_id` | Full refresh |
| `teams` | `GET /api/teams/search` | `id` | Full refresh |
| `folders` | `GET /api/search` | `uid` | Full refresh |
| `dashboards` | `GET /api/search` | `uid` | Full refresh |
| `library_panels` | `GET /api/library-elements` | `uid` | Full refresh |
| `data_sources` | `GET /api/datasources` | `uid` | Full refresh |
| `service_accounts` | `GET /api/serviceaccounts/search` | `id` | Full refresh |
| `alert_rules` | `GET /api/v1/provisioning/alert-rules` | `uid` | Full refresh |
| `contact_points` | `GET /api/v1/provisioning/contact-points` | `uid` | Full refresh |
| `mute_timings` | `GET /api/v1/provisioning/mute-timings` | `name` | Full refresh |
| `annotations` | `GET /api/annotations` | `id` | Incremental on `time` |

- Folders and dashboards come from the search API (`/api/search`, type `dash-folder` and `dash-db`), 1,000 a page: the list, not each dashboard's JSON model.
- Users, teams, data sources, service accounts, alert rules, contact points and mute timings need the Admin role; switch **Admin streams** off for a Viewer token.
- Annotations are read newest first between `from` and `to` (milliseconds), 1,000 at a time, paging back by the oldest time read; an incremental sync starts from the saved cursor less **Minutes to read again**. Without a start date, the last 30 days.
- Data sources: Grafana's API leaves secure settings (passwords, keys) out, and so does this source.
- The alert rule column `for` is named `for_duration` in the warehouse.
- Left out for now: dashboard JSON models and versions, playlists, reports, alert instances and silences, query history.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (4,160 rows over 12 streams), new and changed data, and an incremental sync (1,532 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Grafana's own API reference, in the shape it documents; it was not captured from a real Grafana.
- **Not tested against a real Grafana Grafana yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
