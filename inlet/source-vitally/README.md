# Inlet source: Vitally

A **Vitally** source for [Rosetta Inlet](../core): reads the accounts, organizations, users, admins, notes, tasks, conversations and NPS responses of a Vitally customer success workspace through the **Vitally REST API** (`https://<subdomain>.rest.vitally.io`, or `rest.vitally-eu.io` in the EU).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Vitally's API documentation, in the shape it documents. This source has **not been run against a real Vitally account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-vitally-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Vitally**, and fill in the form.

## Signing in

1. **API key**: in Vitally, **Settings → Integrations → REST API**, switch it on and copy the secret token. It is sent with Basic auth, as the user name with no password.
2. **Region**: `us` or `eu`.
3. **Subdomain** (US only): `acme` in `https://acme.rest.vitally.io`.

**Test source** reads one account (`GET /resources/accounts`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Vitally REST API key: Settings → Integrations → REST API → Enable, then copy the secret token. |
| Region | `us` | us for accounts on vitally.io, eu for accounts on vitally-eu.io. |
| Subdomain | none | US accounts only: the first part of your REST address, acme in https://acme.rest.vitally.io (Vitally shows it next to the key). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `accounts` | `id` |  | Active and churned; traits, segments and key roles as JSON |
| `organizations` | `id` |  |  |
| `users` | `id` |  | Their accounts and organizations as JSON |
| `admins` | `id` |  |  |
| `notes` | `id` |  | The note's HTML as text |
| `tasks` | `id` |  |  |
| `conversations` | `id` |  |  |
| `nps_responses` | `id` |  | One row a response |

Every list is read 100 to a page with Vitally's cursor. The REST API has no filter on change time, so every sync reads every stream whole. Custom traits stay together in the `traits` JSON column.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
