# Inlet source: SendGrid

A **SendGrid** source for [Rosetta Inlet](../core): reads contact lists, segments, single sends, templates, suppressions and daily email stats from SendGrid through SendGrid's API v3 (`https://api.sendgrid.com/v3`, or `api.eu.sendgrid.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sendgrid-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SendGrid**, and fill in the form.

## Signing in

An API key (**Settings** → **API Keys** → **Create API Key**) with read access to Marketing, Suppressions, Stats and Template Engine. Accounts or subusers pinned to SendGrid's EU region pick `eu` as **Region**. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From SendGrid: Settings → API Keys → Create API Key, with Read Access to Marketing, Suppressions, Stats and Template Engine (or Full Access). Kept in Studio's keystore. |
| Region | `global` | global for most accounts; eu for an account or subuser pinned to SendGrid's EU region. |
| Start date | none | Suppressions added and stats from this day on (YYYY-MM-DD). Empty for all suppressions and the last 90 days of stats. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `lists` | `GET /marketing/lists` | `id` | full refresh |
| `segments` | `GET /marketing/segments/2.0` | `id` | full refresh |
| `single_sends` | `GET /marketing/singlesends` | `id` | full refresh |
| `templates` | `GET /templates` | `id` | full refresh |
| `bounces` | `GET /suppression/bounces` | `email` | `created` |
| `blocks` | `GET /suppression/blocks` | `email` | `created` |
| `spam_reports` | `GET /suppression/spam_reports` | `email` | `created` |
| `invalid_emails` | `GET /suppression/invalid_emails` | `email` | `created` |
| `global_unsubscribes` | `GET /suppression/unsubscribes` | `email` | `created` |
| `stats` | `GET /stats` | `date` | `date` |

- Suppressions (bounces, blocks, spam reports, invalid emails and global unsubscribes) are read 500 at a time by offset and are incremental by `created` (`start_time`, inclusive); the key is the email address.
- Stats are SendGrid's global email stats by day, incremental by `date` with two days read again; with no start date the first sync reads the last 90 days.
- Marketing contacts themselves are not read in this version: SendGrid gives the full contact list only through an export job. Lists, segments, single sends and templates are read in full each sync.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,200 lists (two pages), 6 segments, 230 single sends (three pages), 15 templates, 1,577 suppressions of five kinds (1,200 bounces over three pages) and 31 days of stats, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,059 rows over 10 streams), new and changed data, and an incremental sync (the new bounces and unsubscribes, the newest of each kind again, and three days of stats). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from SendGrid's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real SendGrid account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
