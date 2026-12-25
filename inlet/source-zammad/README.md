# Inlet source: Zammad

Reads the users, organizations, groups, tickets (with the articles of each) of a [Zammad](https://zammad.org) helpdesk, hosted or your own, into a warehouse, through Zammad's REST API (`https://<your helpdesk>/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zammad's API documentation, in the shape it documents. This source has **not been run against a real Zammad account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zammad-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zammad**, and fill in the form.

## Signing in

1. **Helpdesk address**: like `acme.zammad.com` or your own server's address (HTTPS).
2. **Access token**: in Zammad, your avatar → **Profile → Token Access → Create**, with the `ticket.agent` and `admin.user` permissions (`admin.organization` and `admin.group` for those lists). It is sent as `Authorization: Token token=…`.

**Test source** reads the token's user (`GET /users/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Helpdesk address | required | The address of your Zammad, like acme.zammad.com or help.acme.example (HTTPS). |
| Access token | required | Kept in Studio's keystore. A Zammad access token: your avatar → Profile → Token Access → Create, with the ticket.agent and admin.user permissions (admin.organization and admin.group for those lists). It reads what the token's user can see. |
| Start date | none | Read tickets changed on or after this day (YYYY-MM-DD). Empty for the last year. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  |  |
| `organizations` | `id` |  |  |
| `groups` | `id` |  |  |
| `tickets` | `id` | `updated_at` | Searched by updated_at, from the last change read; group, state and priority names expanded |
| `ticket_articles` | `id` |  | The articles of each ticket changed since the start date |

Users, organizations, groups and tickets are read 100 a page. Tickets come from the ticket search (`updated_at:>=…`, sorted by `updated_at`), so after the first sync only changed tickets are read; articles are read again for every ticket changed since the start date. Users, organizations and groups are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
