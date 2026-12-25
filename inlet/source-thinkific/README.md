# Inlet source: Thinkific

A **Thinkific** source for [Rosetta Inlet](../core): reads the users, courses, enrollments, orders and products of a Thinkific school through the **Thinkific Admin API** (`https://api.thinkific.com/api/public/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Thinkific's API documentation, in the shape it documents. This source has **not been run against a real Thinkific account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-thinkific-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Thinkific**, and fill in the form.

## Signing in

1. **Subdomain**: the first part of your school's address (`yourschool` in `yourschool.thinkific.com`); a full address works too. Sent in the `X-Auth-Subdomain` header.
2. **API key**: **Settings → Code & analytics → API** (a school owner can see it). Sent in the `X-Auth-API-Key` header.

**Test source** reads one user (`GET /users`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Subdomain | required | The first part of your school's address: yourschool in yourschool.thinkific.com. |
| API key | required | Kept in Studio's keystore. The school's API key: Settings → Code & analytics → API. Sent in the X-Auth-API-Key header. |
| Start date | none | Read enrollments that changed on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. The other streams are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  |  |
| `courses` | `id` |  |  |
| `enrollments` | `id` | `updated_at` | From `query[updated_after]` |
| `orders` | `id` |  | Amounts in cents and dollars |
| `products` | `id` |  | Prices as JSON |

Lists are read 100 to a page. Enrollments are asked for from the start date, or the newest `updated_at` already read, so progress and completions are picked up. Left out for now: chapters, contents, coupons, groups and course reviews.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
