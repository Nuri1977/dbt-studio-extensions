# Inlet source: Freshservice

A **Freshservice** source for [Rosetta Inlet](../core): reads the tickets, problems, changes, requesters, agents, groups, departments and assets of a Freshservice service desk through the **Freshservice API v2** (`https://<domain>.freshservice.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Freshservice's API documentation, in the shape it documents. This source has **not been run against a real Freshservice account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshservice-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Freshservice**, and fill in the form.

## Signing in

1. **Domain**: your Freshservice address, such as `acme.freshservice.com` (or just `acme`).
2. **API key**: in Freshservice, click your profile picture → **Profile settings**, and copy **Your API key**. It is sent with HTTP Basic (the key as the user, `X` as the password) and reads what its agent can see; an admin's key reads everything.

**Test source** reads the key's agent (`GET /agents/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Domain | required | `acme.freshservice.com` or `acme`. |
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read tickets, problems and changes updated on or after this day. Empty for everything since 2010. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `tickets` | `id` | `updated_at` | Incidents and service requests, with their stats |
| `problems` | `id` | `updated_at` | |
| `changes` | `id` | `updated_at` | |
| `requesters` | `id` | | |
| `agents` | `id` | | |
| `groups` | `id` | | Agent groups |
| `departments` | `id` | | |
| `assets` | `id` | | |

Each incremental sync asks for records updated since a minute before the newest time already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
