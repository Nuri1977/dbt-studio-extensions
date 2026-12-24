# Inlet source: Zuora

A **Zuora** source for [Rosetta Inlet](../core): reads accounts, contacts, subscriptions, rate plans, rate plan charges, the product catalog (products, product rate plans and product rate plan charges), invoices, invoice items, credit memos, payments, refunds and usage of a Zuora tenant through Zuora's **Object Query API** (`GET /object-query/<object>` on your tenant's REST endpoint, `https://rest.<...>.zuora.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zuora's developer documentation, in the shape it documents. This source has **not been run against a real Zuora tenant yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zuora-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zuora**, and fill in the form.

## Signing in

Zuora's REST API signs in with **OAuth 2.0 client credentials**: an OAuth client (a client ID and secret) belongs to one Zuora user and reads with that user's rights. The source asks `POST /oauth/token` for a token (the client ID and secret in the form body, `grant_type=client_credentials`) and sends it as `Authorization: Bearer` on every query; a token lasts an hour and a new one is asked for when it runs out.

1. Pick your tenant's **REST endpoint**: US Production `rest.na.zuora.com` (Cloud 1) or `rest.zuora.com` (Cloud 2), EU Production `rest.eu.zuora.com`, APAC Production `rest.ap.zuora.com`, the API Sandboxes (`rest.sandbox.na.zuora.com`, `rest.apisandbox.zuora.com`, `rest.sandbox.eu.zuora.com`) or the Developer and Central Sandboxes (`rest.test.zuora.com`, `rest.test.eu.zuora.com`, `rest.test.ap.zuora.com`). A client works only on the tenant it was made in.
2. Best make (or pick) a Zuora user with a **read-only role** that can see customer accounts, billing and payments, so the source can read and not change anything.
3. **Settings → Administration → Manage Users**, open that user, and under **OAuth Clients** make a new client. Copy the **client ID** and **client secret** at once: Zuora shows the secret only when the client is made.
4. **Multi-entity** only: if the client can reach more than one entity, give the **Entity ID** to read; it is sent as the `Zuora-Entity-Ids` header. Leave it empty otherwise.

**Test source** signs in and lists one account (`GET /object-query/accounts?pageSize=1`), which checks the client and the user's right to read accounts. The client secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| REST endpoint | `rest.na.zuora.com` | The tenant's REST API host (Production, API Sandbox, or Developer and Central Sandbox, per data center). |
| Client ID | required | An OAuth client's ID. Spaces around it are trimmed. |
| Client secret | required | Kept in Studio's keystore. |
| Start date | none | Read invoices, invoice items, credit memos, payments, refunds and usage updated on or after this day (YYYY-MM-DD). Empty for all of them. Accounts, contacts, subscriptions, rate plans, charges and the product catalog are always read whole the first time. |
| Entity ID | none | Only for Multi-entity tenants: the entity to read, sent as `Zuora-Entity-Ids`. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `accounts` | `GET /object-query/accounts` | `id` | Incremental on `updated_date` |
| `contacts` | `GET /object-query/contacts` | `id` | Incremental on `updated_date` |
| `subscriptions` | `GET /object-query/subscriptions` | `id` | Incremental on `updated_date` |
| `rate_plans` | `GET /object-query/rate-plans` | `id` | Incremental on `updated_date` |
| `rate_plan_charges` | `GET /object-query/rate-plan-charges` | `id` | Incremental on `updated_date` |
| `products` | `GET /object-query/products` | `id` | Incremental on `updated_date` |
| `product_rate_plans` | `GET /object-query/product-rate-plans` | `id` | Incremental on `updated_date` |
| `product_rate_plan_charges` | `GET /object-query/product-rate-plan-charges` | `id` | Incremental on `updated_date` |
| `invoices` | `GET /object-query/invoices` | `id` | Incremental on `updated_date` (from the start date) |
| `invoice_items` | `GET /object-query/invoice-items` | `id` | Incremental on `updated_date` (from the start date) |
| `credit_memos` | `GET /object-query/credit-memos` | `id` | Incremental on `updated_date` (from the start date) |
| `payments` | `GET /object-query/payments` | `id` | Incremental on `updated_date` (from the start date) |
| `refunds` | `GET /object-query/refunds` | `id` | Incremental on `updated_date` (from the start date) |
| `usages` | `GET /object-query/usages` | `id` | Incremental on `updated_date` (from the start date) |

- **Every query** asks for records updated on or after the start (the saved cursor, the start date, or 2000-01-01 for a whole read) with `filter[]=updateddate.GE:<time>` in Zuora's time format (`2025-01-01T00:00:00Z`, whole seconds, never later than the cursor), oldest first (`sort[]=updateddate.ASC`). Zuora requires a `filter[]` on invoice items and rate plan charges; this way every stream always sends one. The record at the saved cursor is read again on the next sync and kept once.
- **Paging** by the opaque `nextPage` cursor in each answer, sent back as `cursor`, 99 records a page (the most Zuora allows; 1 to 99).
- **Subscriptions**: each version of a subscription is its own record with its own `id` and the same `name` (the subscription number, `A-S00000001`); `is_latest_version`, `version`, `original_id` and `previous_subscription_id` tell them apart.
- Fields come in camelCase and become snake_case columns (`accountNumber` → `account_number`, `cMRR` → `cmrr`, `sKU` → `sku`, `uOM` → `uom`). Times are timestamps with a time zone; days (invoice, due, term and effective dates) are dates. A payment's effective date comes as `yyyy-mm-dd hh:mm:ss` and is kept as a date. A field Zuora leaves out of a record is null.
- Custom fields (`*__c`) are not read yet.
- Errors show Zuora's `reasons` messages (or the OAuth error text on a refused sign-in). Rate limits (HTTP 429, with Zuora's `RateLimit-*` and `Concurrency-Limit-*` headers) are retried with a growing wait.
- Left out for now: amendments, orders and order actions, debit memos, credit and debit memo items, payment, refund and credit memo applications, payment methods, taxation items, billing and payment runs, rate plan charge tiers, prepaid balances and custom objects (each its own Object Query list, so they can be added the same way), and anything outside the Object Query API (reports, AQuA and Data Query exports).

## Tests

- `npm test`: the config has no problems, the REST endpoints, the OAuth client in the form body (trimmed, the secret kept as a secret), the `Zuora-Entity-Ids` header only when an entity is given, error texts (Zuora's `reasons`, a message, an OAuth error), every stream's object query and cursor, the start date (billing documents, payments and usage from it; the rest whole), the `updateddate.GE` filter in Zuora's time format, paging, row mapping, **Test source** (signed in, refused client, bad settings), the recorded API's own rules, registration and what happens without the core: 14 tests. `tests/recorded.test.js` adds 6 more: a full run against **recorded responses** (`tests/recorded/`: on a Multi-entity tenant on the EU Production endpoint, 260 accounts, 400 contacts, 320 subscriptions (some in two versions), 360 rate plans, 450 rate plan charges, 30 products, 90 product rate plans, 180 product rate plan charges, 1,200 invoices, 2,400 invoice items, 120 credit memos, 1,000 payments, 60 refunds and 3,000 usage records, some updated before the start date, with one 429) through the Inlet core into a DuckDB warehouse: check, refused client, discover, a first sync (9,174 rows over 14 streams), new and changed data, and an incremental sync (48 rows: what changed or is new, and the record at each saved cursor read again). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Zuora's own developer documentation (developer.zuora.com: the v1 API reference's Object Queries and OAuth sections and the Object Query guide on filters, fields and sorting), in the shape it documents; it was not captured from a real tenant.
- **Not tested against a real Zuora tenant yet**, and not yet run in the desktop app. A run with a real tenant may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
