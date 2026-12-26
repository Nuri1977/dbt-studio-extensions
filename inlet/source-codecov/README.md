# Inlet source: Codecov

Reads the repositories with their coverage totals, the newest commits, the pull requests and branches of each repository, and the users of a [Codecov](https://about.codecov.io) owner (a user or organization) into a warehouse, through Codecov's REST API (`https://api.codecov.io/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Codecov's API documentation, in the shape it documents. This source has **not been run against a real Codecov account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-codecov-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Codecov**, and fill in the form.

## Signing in

1. **API token**: in Codecov, **Settings → Access → Generate token**.
2. **Git host** and **Owner**: where the code lives and the user or organization name there, as in `app.codecov.io/gh/<owner>`.

**Test source** counts the owner's repositories. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. In Codecov, Settings → Access → Generate token: an API access token. It reads what your user can see. |
| Git host | `github` | Where the owner's code lives. |
| Owner | required | The user or organization name on the git host, as in app.codecov.io/gh/<owner>. |
| Commits per repository | `500` | How many of the newest commits to read for each repository (100 a page). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `repos` | `name` |  | Repositories, with their coverage totals as JSON and the coverage percent |
| `commits` | `repo`, `commitid` |  | The newest commits of each repository (Commits per repository), with their coverage |
| `pulls` | `repo`, `pullid` |  | Pull requests of each repository, with base and head coverage as JSON |
| `branches` | `repo`, `name` |  | Branches of each repository |
| `users` | `username` |  | Users of the owner (an admin token sees them all) |

Every stream is read whole on each sync, repository by repository, 100 rows a page; commits stop after the number set in **Commits per repository**.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
