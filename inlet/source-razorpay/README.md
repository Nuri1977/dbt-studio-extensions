# Inlet source: Razorpay

A **Razorpay** source for [Rosetta Inlet](../core): reads the payments, orders, refunds, customers, settlements, invoices, plans and subscriptions of a Razorpay account through the **Razorpay API v1** (`https://api.razorpay.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Razorpay's API documentation, in the shape it documents. This source has **not been run against a real Razorpay account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-razorpay-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Razorpay**, and fill in the form.

## Signing in

1. **Key id** (`rzp_live_…` or `rzp_test_…`) and **key secret**: in the Razorpay dashboard, **Account & Settings → API Keys**. They are sent with Basic auth.

**Test source** reads one payment (`GET /v1/payments`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Key id | required | Your API key id (rzp_live_… or rzp_test_…): Account & Settings → API Keys in the Razorpay dashboard. |
| Key secret | required | Kept in Studio's keystore. The secret shown once when the key was made. |
| Start date | none | Read payments, orders and refunds made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `payments` | `id` | `created_at` | Amounts in paise; notes as JSON |
| `orders` | `id` | `created_at` |  |
| `refunds` | `id` | `created_at` |  |
| `customers` | `id` |  |  |
| `settlements` | `id` |  |  |
| `invoices` | `id` |  | Line items as JSON |
| `plans` | `id` |  | The plan's item as columns |
| `subscriptions` | `id` |  |  |

Lists are read 100 to a page, Razorpay's largest. Amounts are whole numbers in paise, as Razorpay gives them; times are Unix seconds, written as timestamps. An incremental sync reads payments, orders and refunds made since a day before the newest one it has read; a payment's later refund status comes with a full refresh.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
