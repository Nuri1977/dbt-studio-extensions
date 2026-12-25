# Inlet source: MailerLite

A **MailerLite** source for [Rosetta Inlet](../core): reads the subscribers, groups, segments, campaigns and automations of a MailerLite account through the **MailerLite API** (`https://connect.mailerlite.com/api`, the current API, not the classic one).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from MailerLite's API documentation, in the shape it documents. This source has **not been run against a real MailerLite account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mailerlite-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → MailerLite**, and fill in the form.

## Signing in

In MailerLite, open **Integrations → MailerLite API → Generate new token** and copy the token. It is sent as a Bearer token. **Test source** reads one subscriber (`GET /subscribers`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A MailerLite API token: Integrations → MailerLite API → Generate new token. Sent as a Bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `subscribers` | `id` |  | Read by cursor, 100 at a time |
| `groups` | `id` |  |  |
| `segments` | `id` |  |  |
| `campaigns` | `id` |  | Sent, draft and ready campaigns, one slice each |
| `automations` | `id` |  |  |

Every stream is a full refresh: the API has no filter on when a subscriber or campaign changed. MailerLite gives times as `YYYY-MM-DD HH:MM:SS` in UTC, written here as UTC timestamps. Left out for now: subscriber activity, forms and webhooks.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
