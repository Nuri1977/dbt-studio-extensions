# Inlet source: Gladly

A **Gladly** source for [Rosetta Inlet](../core): reads the agents, teams, inboxes, conversation topics and export jobs of a Gladly organization through the **Gladly REST API** (`<organization>.gladly.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Gladly's API documentation, in the shape it documents. This source has **not been run against a real Gladly account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gladly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Gladly**, and fill in the form.

## Signing in

1. **Organization address**: such as `acme.gladly.com`, or `acme.gladly.qa` for a sandbox. Just `acme` means `acme.gladly.com`.
2. **Agent email** and **API token**: in Gladly, **Settings → API Tokens → Create Token**, as a user with the API User permission. They are sent with Basic sign-in.

**Test source** lists the agents (`GET /api/v1/agents`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization address | required | The address of your Gladly organization, such as acme.gladly.com (or acme.gladly.qa for a sandbox), or just acme. |
| Agent email | required | The email address of the Gladly user the API token belongs to. |
| API token | required | Kept in Studio's keystore. Gladly → Settings → API Tokens → Create Token (the user needs the API User permission). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `agents` | `id` |  |  |
| `teams` | `id` |  | The agents of each team as a list of ids |
| `inboxes` | `id` |  |  |
| `topics` | `id` |  | Disabled topics too, with their parent |
| `export_jobs` | `id` |  | The data export jobs and the files each one made |

Every stream is read whole on each sync: these lists are small and Gladly serves them in one answer. Conversations, customers and their items are not read here; Gladly hands them out as files of an export job, which this source lists but does not download.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
