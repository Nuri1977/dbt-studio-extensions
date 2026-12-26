# Inlet source: Bitrise

Reads the apps, builds, pipelines and organizations of a [Bitrise](https://bitrise.io) mobile CI account into a warehouse, through Bitrise's REST API (`https://api.bitrise.io/v0.1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Bitrise's API documentation, in the shape it documents. This source has **not been run against a real Bitrise account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bitrise-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Bitrise**, and fill in the form.

## Signing in

1. **Personal access token**: in Bitrise, your avatar → **Profile settings → Personal access tokens**. It reads the apps you can see.

**Test source** reads your own user. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. In Bitrise, your avatar → Profile settings → Personal access tokens. It reads the apps you can see. |
| Start date | none | Read builds and pipelines triggered on or after this day (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `apps` | `slug` |  | Apps (projects), with their repository and owner |
| `builds` | `slug` | `triggered_at` | Builds of each app: status (0 running, 1 success, 2 failed, 3 aborted, 4 aborted with success), workflow, branch, commit and times |
| `pipelines` | `id` | `triggered_at` | Pipeline runs of each app |
| `organizations` | `slug` |  | Workspaces (organizations) you belong to |

Builds are read app by app with Bitrise's `after` filter, from an hour before the newest one read; pipelines are read whole and only the newer ones kept; apps and organizations are read whole. Lists page with Bitrise's `next` token, 50 rows a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
