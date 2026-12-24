# Inlet source: Prismic

A **Prismic** source for [Rosetta Inlet](../core): reads the published documents (every language), the refs (the master ref and releases) and the languages of a Prismic repository through the **Prismic Document API v2** (`https://<repo>.cdn.prismic.io/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Prismic's API documentation, in the shape it documents. This source has **not been run against a real Prismic account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-prismic-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Prismic**, and fill in the form.

## Signing in

1. **Repository name**: the first part of the repository's address (`acme` in `acme.prismic.io`; the whole address is fine too).
2. **Access token**: only when the repository's API is private, from **Settings → API & Security → Generate an Access Token**. It is sent as the `access_token` query parameter.

**Test source** reads the repository's API entry (`GET /api/v2`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Repository name | required | The first part of the repository's address, such as acme in acme.prismic.io. |
| Access token | none | Kept in Studio's keystore. Needed only when the API is private: Settings → API & Security → Generate an Access Token. |
| Documents published from | `2015-01-01` | The first sync reads documents last published on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `refs` | `id` |  | The master ref and any releases |
| `languages` | `id` |  |  |
| `documents` | `id` | `last_publication_date` | Read at the master ref, every language (`lang=*`); the content as JSON in `data` |

Documents are read 100 to a page, ordered by their last publication time. Prismic's date filter works by day, so each incremental sync asks for documents published from the day of the newest one already read and keeps those published since it. Unpublished documents are not seen; a full refresh drops them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
