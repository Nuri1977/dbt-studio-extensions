# Inlet source: Moosend

A **Moosend** source for [Rosetta Inlet](../core): reads the mailing lists, subscribed members and campaigns of a Moosend account through the **Moosend API v3** (`https://api.moosend.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Moosend's API documentation, in the shape it documents. This source has **not been run against a real Moosend account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-moosend-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Moosend**, and fill in the form.

## Signing in

1. **API key**: in Moosend, **Settings → API key**. It is sent as the `apikey` query parameter.

**Test source** reads the first page of your mailing lists. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Moosend, Settings → API key. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `mailing_lists` | `id` |  | Member counts; custom field definitions as JSON |
| `subscribers` | `list_id`, `id` |  | The subscribed members of each list; key is the list and the member |
| `campaigns` | `id` |  | Send numbers as columns; lists as JSON |

Moosend writes times as `/Date(…)/`; they are read as timestamps. The API has no filter for what changed, so every stream is read whole on each sync. Only subscribed members are read, not unsubscribed, bounced or removed ones.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
