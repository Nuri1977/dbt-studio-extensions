# Inlet source: Teachable

A **Teachable** source for [Rosetta Inlet](../core): reads the courses, students, transactions and pricing plans of a Teachable school through the **Teachable Public API v1** (`https://developers.teachable.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Teachable's API documentation, in the shape it documents. This source has **not been run against a real Teachable account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-teachable-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Teachable**, and fill in the form.

## Signing in

1. **API key**: in your school admin, **Settings → API → Add API key**. The Public API needs a Teachable plan that includes it. It is sent in the `apiKey` header.

**Test source** reads the first course. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In your school admin, Settings → API → Add API key. The Public API needs a plan that includes it. |
| Start date | none | Read transactions made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `courses` | `id` |  |  |
| `users` | `id` |  | Your students: id, email and name, as the list gives them |
| `transactions` | `id` | `created_at` | Amounts in cents |
| `pricing_plans` | `id` |  | Frequency as JSON |

An incremental sync asks for transactions from a day before the newest one it has read; the warehouse keeps one row a transaction. Courses, students and pricing plans are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
