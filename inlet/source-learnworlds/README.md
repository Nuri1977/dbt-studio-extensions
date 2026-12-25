# Inlet source: LearnWorlds

A **LearnWorlds** source for [Rosetta Inlet](../core): reads the users, courses, bundles and payments of a LearnWorlds school through the **LearnWorlds API v2** (`https://<your school>/admin/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from LearnWorlds's API documentation, in the shape it documents. This source has **not been run against a real LearnWorlds account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-learnworlds-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → LearnWorlds**, and fill in the form.

## Signing in

1. **School address**: like `yourschool.learnworlds.com`, or your own domain.
2. **Client ID** and **Access token**: in your school admin, **Settings → Developers → API**. The API needs a LearnWorlds plan that includes it. The token is sent as a bearer token and the Client ID as the `Lw-Client` header.

**Test source** reads the first course. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| School address | required | Your school's address, like yourschool.learnworlds.com or your own domain. |
| Client ID | required | In your school admin, Settings → Developers → API: the Client ID. Sent as the Lw-Client header. |
| Access token | required | Kept in Studio's keystore. On the same page, the server-to-server access token (generate one if there is none). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  | Tags, UTM values and custom fields as JSON |
| `courses` | `id` |  | Categories and author as JSON |
| `bundles` | `id` |  | Products as JSON |
| `payments` | `id` |  | The product as columns |

LearnWorlds gives times as seconds since 1970; they are read as timestamps. The API has no filter for what changed, so every stream is read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
