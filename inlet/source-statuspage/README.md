# Inlet source: Statuspage

A **Statuspage** source for [Rosetta Inlet](../core): reads pages, components, component groups, incidents and their updates, subscribers, metrics, incident templates and, if you choose, page access users and groups of Atlassian Statuspage through the **Statuspage manage API (`https://api.statuspage.io/v1`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Statuspage's API reference, in the shape it documents. This source has **not been run against a real Statuspage account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-statuspage-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Statuspage**, and fill in the form.

## Signing in

1. In Statuspage, open your avatar → **API info** and copy the API key (or create one).
2. Paste it in **API key**. It is sent as `Authorization: OAuth <key>`; a key pasted with the word OAuth in front is accepted.
3. Optionally list the **page IDs** to read (comma separated); empty reads every page the key can manage.

**Test source** lists the pages the key can manage (`GET /pages`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A Statuspage API key (your avatar → API info → Create key). It reads every page of its organization with its owner's rights, and is sent as the Authorization: OAuth header. |
| Page IDs | none | Only read these pages: their IDs, separated by commas (a page's ID is in API info, and in its manage address after /pages/). Empty for every page the key reads. |
| Minutes to read again | `10` | Each incremental sync also keeps incidents and incident updates changed this many minutes before the saved cursor. |
| Read subscribers | `true` | Also read the subscribers stream (e-mail addresses, phone numbers and webhook endpoints of the people and systems notified). |
| Subscriber state | `active` | Which subscribers to read: active (Statuspage's default), unconfirmed, quarantined, or all of them. |
| Read page access users and groups | `false` | Also read the page_access_users and page_access_groups streams. Only audience-specific pages have them; leave this off otherwise. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `pages` | `GET /pages` | `id` | Full refresh |
| `components` | `GET /pages/{id}/components` | `id` | Full refresh |
| `component_groups` | `GET /pages/{id}/component-groups` | `id` | Full refresh |
| `incidents` | `GET /pages/{id}/incidents` | `id` | Incremental on `updated_at` |
| `incident_updates` | `GET /pages/{id}/incidents` | `id` | Incremental on `updated_at` |
| `subscribers` (if chosen) | `GET /pages/{id}/subscribers` | `id` | Full refresh |
| `metrics` | `GET /pages/{id}/metrics` | `id` | Full refresh |
| `incident_templates` | `GET /pages/{id}/incident_templates` | `id` | Full refresh |
| `page_access_users` (if chosen) | `GET /pages/{id}/page_access_users` | `id` | Full refresh |
| `page_access_groups` (if chosen) | `GET /pages/{id}/page_access_groups` | `id` | Full refresh |

- Components, groups, incidents, subscribers, metrics, templates and page access users and groups are read for each page.
- Incidents come newest first, 100 a page; every page is read on each sync and only incidents (and their updates, from each incident's `incident_updates`) changed since the saved cursor, less **Minutes to read again**, are kept.
- Subscribers are read only when chosen, in the chosen state (active by default), oldest first; page access users and groups only when chosen (Audience-specific pages).
- Statuspage allows about one request a second and answers 420 or 429 when it is over; both are retried with a growing wait.
- Left out for now: metric data points, status embed config, postmortem bodies beyond the incident fields.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,332 rows over 10 streams), new and changed data, and an incremental sync (596 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Statuspage's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Statuspage account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
