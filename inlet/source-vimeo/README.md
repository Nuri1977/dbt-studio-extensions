# Inlet source: Vimeo

A **Vimeo** source for [Rosetta Inlet](../core): reads the videos, folders and showcases of a Vimeo account through the **Vimeo API 3.4** (`https://api.vimeo.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Vimeo's API documentation, in the shape it documents. This source has **not been run against a real Vimeo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-vimeo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Vimeo**, and fill in the form.

## Signing in

At **developer.vimeo.com → My Apps**, make an app (or open yours), then **Generate an access token** with the **Private** and **Public** scopes. It is sent as a Bearer token. **Test source** reads the account (`GET /me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A token of an app at developer.vimeo.com (My Apps → your app → Generate an access token), with the Private and Public scopes. Sent as a Bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `videos` | `id` |  | Plays and privacy; tags as a list of names |
| `folders` | `id` |  | Formerly projects |
| `showcases` | `id` |  | Formerly albums |

Every stream is a full refresh, read 100 at a time, oldest first, by following `paging.next`. The key is the number at the end of each item's `uri`. Left out for now: per-video analytics (an API of its own), comments, channels and likes.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
