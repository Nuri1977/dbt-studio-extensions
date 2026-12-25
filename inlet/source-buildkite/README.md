# Inlet source: Buildkite

A **Buildkite** source for [Rosetta Inlet](../core): reads the pipelines, builds, agents, clusters and teams of a Buildkite organization through the **Buildkite REST API v2** (`https://api.buildkite.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Buildkite's API documentation, in the shape it documents. This source has **not been run against a real Buildkite account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-buildkite-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Buildkite**, and fill in the form.

## Signing in

1. **API access token**: make one in **Personal Settings → API Access Tokens**, for the organization, with the `read_organizations`, `read_pipelines`, `read_builds`, `read_agents`, `read_clusters` and `read_teams` scopes. It is sent as a Bearer token.
2. **Organization slug**: the part after `buildkite.com/` in the organization's address (a whole address is fine too).

**Test source** reads the organization (`GET /v2/organizations/<slug>`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API access token | required | Kept in Studio's keystore. A Buildkite API access token with the read_organizations, read_pipelines, read_builds, read_agents, read_clusters and read_teams scopes: Personal Settings → API Access Tokens. |
| Organization slug | required | The organization's slug, the part after buildkite.com/ in its address. |
| Builds from | `2024-01-01` | The first sync reads builds created on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `pipelines` | `id` |  |  |
| `builds` | `id` | `created_at` | Jobs counted in `job_count`; the jobs themselves are not read |
| `agents` | `id` |  | Connected agents only, as Buildkite lists them |
| `clusters` | `id` |  |  |
| `teams` | `id` |  |  |

Lists are read 100 to a page, following the `Link` header. Builds are read with `created_from`, and each incremental sync reads the last two days again, so builds that were still running are read again once they finish.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
