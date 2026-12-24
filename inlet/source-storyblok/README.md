# Inlet source: Storyblok

A **Storyblok** source for [Rosetta Inlet](../core): reads the stories, components, assets, datasources and tags of a Storyblok space through the **Storyblok Management API v1** (`https://mapi.storyblok.com/v1` in the EU, `api-us`, `api-ap`, `api-ca` or the China host elsewhere).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Storyblok's API documentation, in the shape it documents. This source has **not been run against a real Storyblok account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-storyblok-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Storyblok**, and fill in the form.

## Signing in

1. **Personal access token**: **My Account → Account settings → Personal access token → Generate new token**. It is sent in the `Authorization` header and reads every space its user can.
2. **Space ID** and **Region**: the number in the space's **Settings → General**, and the region the space was made in.

**Test source** reads the space (`GET /v1/spaces/<id>`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A Storyblok personal access token: My Account → Account settings → Personal access token → Generate new token. |
| Space ID | required | The number in the space's Settings → General (also in its address in the app). |
| Region | `eu` | Where the space is kept, as chosen when it was made. |
| Stories changed from | `2020-01-01` | The first sync keeps stories changed on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `stories` | `id` | `updated_at` | Story details and status; the content itself is not read |
| `components` | `id` |  | Block definitions with their schema as JSON |
| `assets` | `id` |  |  |
| `datasources` | `id` |  |  |
| `tags` | `name` |  | Keyed on the tag name |

Lists are read 100 to a page. The stories list is read in full on each incremental sync, keeping the stories changed from a day before the newest change already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
