# Inlet source: Pinpoint

A **Pinpoint** source for [Rosetta Inlet](../core): reads the jobs, applications, candidates, departments and locations of a Pinpoint recruiting account through the **Pinpoint API v1** (`https://<subdomain>.pinpointhq.com/api/v1`, in the JSON:API format).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Pinpoint's API documentation, in the shape it documents. This source has **not been run against a real Pinpoint account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pinpoint-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pinpoint**, and fill in the form.

## Signing in

1. **Subdomain**: the first part of your Pinpoint address (acme for acme.pinpointhq.com).
2. **API key**: in Pinpoint, **Settings → API Keys → Add API key** (an admin can). It is sent in the `X-API-KEY` header.

**Test source** reads the first job. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | required | The first part of the address you sign in at: acme for acme.pinpointhq.com. |
| API key | required | Kept in Studio's keystore. In Pinpoint, Settings → API Keys → Add API key (an admin can). It reads everything in the account. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `jobs` | `id` |  | Department and location as ids |
| `applications` | `id` |  | Job, candidate and stage as ids |
| `candidates` | `id` |  | Tags as JSON |
| `departments` | `id` |  |  |
| `locations` | `id` |  |  |

Every stream is read whole on each sync, 100 records a page, so an application's new stage shows on the next sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
