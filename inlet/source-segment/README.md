# Inlet source: Segment

A **Segment** source for [Rosetta Inlet](../core): reads the sources, destinations, warehouses, tracking plans, users and (on Business plans) the audit trail of a Segment workspace through the **Segment Public API (`https://api.segmentapis.com`, or `eu1.api.segmentapis.com` for EU workspaces)**. It reads how the workspace is set up, not the events Segment collects.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Segment's API reference, in the shape it documents. This source has **not been run against a real Segment workspace yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-segment-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Segment**, and fill in the form.

## Signing in

In Segment, open **Settings → Workspace settings → Access Management → Tokens** and make a Public API token with the **Workspace Member** role or higher. It is sent as a bearer token. Pick the **eu** region for EU workspaces. **Test source** reads the workspace (`GET /`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Public API token | required | A Public API token with the Workspace Member role or higher. |
| Region | `us` | `eu` for EU workspaces. |
| Read the audit trail | off | Also read the workspace's audit trail (Business plans only; other plans refuse it). |
| Start date | none | Read audit events from this day (YYYY-MM-DD) on the first sync. Empty for every one Segment keeps. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `sources` | `GET /sources` | `id` | Full refresh |
| `destinations` | `GET /destinations` | `id` | Full refresh |
| `warehouses` | `GET /warehouses` | `id` | Full refresh |
| `tracking_plans` | `GET /tracking-plans` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |
| `audit_events` | `GET /audit-events` | `id` | Incremental on `timestamp` (only when switched on) |

- Every list is read 200 at a time with `pagination.count`, following `pagination.next` as `pagination.cursor`. Audit events are asked from `startTime` (the start date or the saved `timestamp`).
- **Settings and keys stay out**: the connection settings of sources, destinations and warehouses (which can hold API keys and passwords) and the sources' write keys are never read into the warehouse. Each row keeps the kind of integration (`catalog_name`) instead.
- Left out for now: the events of each tracking plan, functions, spaces and profiles, and delivery metrics.

## Tests

- `npm test`: the config has no problems, sign-in and regions, the audit trail switch, paging, that settings and keys stay out, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (768 rows over 6 streams, with one rate limit answer), new data, and an incremental sync (296 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Segment's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Segment workspace yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
