# Inlet source: Salesloft

A **Salesloft** source for [Rosetta Inlet](../core): reads people, accounts, cadences, cadence memberships, calls, emails, notes, users, steps and person stages of a [Salesloft](https://salesloft.com) team through Salesloft's **REST API v2** (`https://api.salesloft.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)). It needs no code of its own and bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Salesloft's API reference, in the shape it documents. This source has **not been run against a real Salesloft account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-salesloft-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Salesloft**, and fill in the form.

## Signing in

Salesloft takes an **API key**, sent as a Bearer token.

1. In Salesloft, open **Your Applications → API Keys → Create New** (team admins can make keys for the team).
2. Name it (`Rosetta Inlet`), and copy the key (it starts with `ak_`).
3. Paste it into the form.

The key reads what the user who made it can see, so make it as a user who sees the whole team. It is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From Your Applications → API Keys. Kept in Studio's keystore. |
| Start date | none | Read people, accounts, cadences, cadence memberships, calls, emails and notes changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `people` | `GET /people` | `id` | Incremental on `updated_at` |
| `accounts` | `GET /accounts` | `id` | Incremental on `updated_at` |
| `cadences` | `GET /cadences` | `id` | Incremental on `updated_at` |
| `cadence_memberships` | `GET /cadence_memberships` | `id` | Incremental on `updated_at` |
| `calls` | `GET /activities/calls` | `id` | Incremental on `updated_at` |
| `emails` | `GET /activities/emails` | `id` | Incremental on `updated_at` |
| `notes` | `GET /notes` | `id` | Incremental on `updated_at` |
| `users` | `GET /users` | `id` | Full refresh |
| `steps` | `GET /steps` | `id` | Full refresh |
| `person_stages` | `GET /person_stages` | `id` | Full refresh |

- Incremental streams are asked for oldest change first (`sort_by=updated_at`, `sort_direction=ASC`, `per_page=100`) with `updated_at[gte]=<cursor>`, and the next page starts from the last record's `updated_at`, so a long list never needs deep page numbers. State is saved as records come in.
- Full refresh streams are read 100 to a page with `page=1, 2, ...` until there is no next page.
- Related records (owner, account, cadence, person) are kept as their ID columns; times are timestamps with a time zone.
- Rate limits (HTTP 429) are waited out and retried.
- Left out for now: meetings, call data records, imports, custom fields definitions, groups, tags and success records.

## Tests

- `npm test`: the config has no problems, Bearer sign-in, error texts, the `updated_at[gte]` filter and order, paging, row mapping, **Test source** (signed in, a refused key, an empty key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (1,283 rows over 10 streams), new and changed records, and an incremental sync (160 rows, of which 138 are the full refresh streams read whole). 17 tests. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Salesloft's own API reference (REST API v2), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Salesloft account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
