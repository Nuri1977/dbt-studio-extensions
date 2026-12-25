# Inlet source: Breezy HR

A **Breezy HR** source for [Rosetta Inlet](../core): reads the positions, candidates and hiring pipelines of a Breezy HR company through the **Breezy HR API v3** (`https://api.breezy.hr/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Breezy HR's API documentation, in the shape it documents. This source has **not been run against a real Breezy HR account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-breezy-hr-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Breezy HR**, and fill in the form.

## Signing in

Breezy's API has no API keys: it signs in as a Breezy user.

1. **Email** and **Password** of a Breezy user who can see the positions to read. A user made just for this is best. Users who sign in with Google or single sign-on have no password for the API.
2. **Company ID**: the ID of the Breezy company. If it is wrong, **Test source** lists the IDs of the companies the user can open.

The email and password go to `POST /v3/signin`, which answers an access token; it is kept for the day. The password is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Email | required | The email of the Breezy user to sign in as. Breezy's API has no API keys, so it signs in as a user; a user made just for this, with access to the positions to read, is best. |
| Password | required | Kept in Studio's keystore. That user's Breezy password. Sign-in with Google or single sign-on does not work for the API. |
| Company ID | required | The ID of the Breezy company to read. If you leave a wrong one, Test source lists the IDs of the companies the user can open. |
| Position states | `published,closed,archived` | Which positions to read, by state, separated by commas: published, closed, archived, draft, pending. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `positions` | `id` |  | The states named in the settings |
| `candidates` | `id`, `position_id` |  | One read per position |
| `pipelines` | `id` |  | Stages as JSON |

Every stream is read whole on each sync, so a candidate's new stage shows on the next sync. A candidate who applied to two positions has a row for each.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
