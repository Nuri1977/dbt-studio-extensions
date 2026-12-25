# Inlet source: Sage HR

A **Sage HR** source for [Rosetta Inlet](../core): reads the employees, past employees, teams, positions, leave policies and leave requests of a Sage HR company through the **Sage HR API** (`https://<subdomain>.sage.hr/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Sage HR's API documentation, in the shape it documents. This source has **not been run against a real Sage HR account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sage-hr-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Sage HR**, and fill in the form.

## Signing in

1. **Subdomain**: the first part of your Sage HR address (acme for acme.sage.hr).
2. **API key**: in Sage HR, **Settings → Integrations → API**, switch the API on and copy the key (an admin can). It is sent in the `X-Auth-Token` header.

**Test source** reads the first page of employees. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | required | The first part of the address you sign in at: acme for acme.sage.hr. |
| API key | required | Kept in Studio's keystore. In Sage HR, Settings → Integrations → API, switch the API on and copy the key (an admin can). |
| Start date | none | Read leave requests from this day on (YYYY-MM-DD). Empty for a year ago. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `id` |  | Work fields only, no personal contact or birth date |
| `terminated_employees` | `id` |  |  |
| `teams` | `id` |  | Member ids as JSON |
| `positions` | `id` |  |  |
| `leave_policies` | `id` |  |  |
| `leave_requests` | `id` |  | From the start date to a year ahead |

Every stream is read whole on each sync, so a leave request's new status shows on the next sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
