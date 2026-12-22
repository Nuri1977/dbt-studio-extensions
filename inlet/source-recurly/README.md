# Inlet source: Recurly

A **Recurly** source for [Rosetta Inlet](../core): reads accounts, subscriptions, invoices, line items, transactions, plans, add-ons, coupons and credit payments of a Recurly site through Recurly's API v2021-02-25 (`https://v3.recurly.com`, or `https://v3.eu.recurly.com` for sites in the EU data center).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Recurly's API reference, in the shape it documents. This source has **not been run against a real Recurly site yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-recurly-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Recurly**, and fill in the form.

## Signing in

A private API key of the site, sent as the user name of HTTP Basic sign-in with an empty password; every request names the API version in its `Accept` header (`application/vnd.recurly.v2021-02-25+json`).

1. Sign in to Recurly and open the site to read.
2. Open **Integrations → API Credentials**.
3. **Add Private API Key**, give it a name, and copy it into the form.
4. Pick the **Data center** the site is hosted in (`eu` if its address is on `eu.recurly.com`).

Recurly's private keys cannot be limited to reading, so keep the key to this connection. The key is kept in Studio's keystore. Each key belongs to one site.

## Settings

| Field | Default | Notes |
|---|---|---|
| Private API key | required | A private API key of the site (Integrations → API Credentials). Kept in Studio's keystore. |
| Data center | `us` | `us` for sites hosted in the US (`v3.recurly.com`); `eu` for sites hosted in the EU (`v3.eu.recurly.com`). |
| Start date | none | Read only records changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Read line items | on | Line items are the biggest list on most sites; switch this off if you only need invoice totals. |

**Test source** reads the key's site (`GET /sites`) and names it.

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `accounts` | `GET /accounts` | `id` | `updated_at` |
| `subscriptions` | `GET /subscriptions` | `id` | `updated_at` |
| `invoices` | `GET /invoices` | `id` | `updated_at` |
| `line_items` | `GET /line_items` | `id` | `updated_at` |
| `transactions` | `GET /transactions` | `id` | `updated_at` |
| `plans` | `GET /plans` | `id` | `updated_at` |
| `add_ons` | `GET /add_ons` | `id` | `updated_at` |
| `coupons` | `GET /coupons` | `id` | `updated_at` |
| `credit_payments` | `GET /credit_payments` | `id` | `updated_at` |

- Every list is read site-wide, 200 to a page, sorted by `updated_at` oldest first (`sort=updated_at&order=asc`, which Recurly's reference says is the only safe order for paging through changes), following the `next` link while `has_more` is true.
- Each incremental sync starts at the saved cursor (`begin_time`, which Recurly applies to the sort field and includes the time itself), so the record at the cursor is read again; rows read twice keep one copy by key. A closed account stays, with `state` = `inactive` and `deleted_at`; Recurly keeps removed plans and add-ons the same way.
- Times are ISO 8601 and become timestamps with a time zone. **Amounts are in the currency's units** (`19.99`), as Recurly sends them. The account, plan and invoice each record points to are columns (`account_id`, `account_code`, `plan_code`, `invoice_number` ...); addresses, tax details, add-ons, coupon redemptions, custom fields and plan prices are JSON. Card details are only what Recurly shows (brand and last four).
- Rate limits (HTTP 429, with Recurly's `X-RateLimit-*` headers) are waited out and retried.
- Left out for now: items (the item catalog), measured units, unique coupon codes, coupon redemptions, account notes, acquisition data, usage records, shipping addresses and methods, gift cards, dunning campaigns, business entities, external subscriptions and the automated exports; and invoices' own line item lists (read from `line_items` instead).

## Tests

- `npm test`: the config has no problems, the data center, row mapping, sign-in and the version header, paging, the line items switch, a 406 for a missing version, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 390 accounts (30 changed before the start date, 9 closed), 320 subscriptions, 600 invoices, 720 line items, 650 transactions, 8 plans, 6 add-ons, 10 coupons and 40 credit payments, and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,714 rows over 9 streams), new, changed and closed records, and an incremental sync (26 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Recurly's own API reference (v2021-02-25), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Recurly site yet**, and not yet run in the desktop app. A run with a real site may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
