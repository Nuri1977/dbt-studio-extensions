# Inlet source: Cloudflare

A **Cloudflare** source for [Rosetta Inlet](../core): reads accounts, zones, DNS records, account members, Workers scripts, Pages projects, R2 buckets, load balancers, zone rulesets and audit logs of the Cloudflare accounts an API token can read through the **Cloudflare API v4 (`https://api.cloudflare.com/client/v4`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Cloudflare's API reference, in the shape it documents. This source has **not been run against a real Cloudflare account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-cloudflare-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Cloudflare**, and fill in the form.

## Signing in

1. In the Cloudflare dashboard, **My Profile → API Tokens → Create Token**, start from **Read all resources** or a custom token with read permissions for the accounts and zones you want (Account Settings, Zone, DNS, Workers Scripts, Cloudflare Pages, Workers R2 Storage, Load Balancers, Zone WAF / rulesets and Account Audit Logs, all **Read**).
2. Paste the token in **API token**. It is sent as `Authorization: Bearer <token>`.
3. Optionally limit the sync to one **Account ID** (the dashboard shows it on the account's overview page).

**Test source** lists the accounts the token can read (`GET /accounts`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | A Cloudflare API token (My Profile → API Tokens → Create Token, or an account-owned token under Manage Account → Account API Tokens), best made from the Read all resources template or with only read permissions: Account Settings Read, Zone Read, DNS Read, Workers Scripts Read, Pages Read, Workers R2 Storage Read, Load Balancers Read, Zone WAF Read (rulesets) and Audit Logs Read. Sent as a bearer token. The Global API key is not accepted. |
| Account ID | none | Only read this account (the 32-character Account ID on an account's overview page) and its zones. Empty for every account the token can read. |
| Start date | none | Read audit logs from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Minutes to read again | `15` | Each incremental sync also reads audit logs from this many minutes before the saved cursor, since a log can reach the API a little late. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `accounts` | `GET /accounts` | `id` | Full refresh |
| `zones` | `GET /zones` | `id` | Full refresh |
| `dns_records` | `GET /zones/{id}/dns_records` | `id` | Full refresh |
| `account_members` | `GET /accounts/{id}/members` | `account_id`, `id` | Full refresh |
| `workers_scripts` | `GET /accounts/{id}/workers/scripts` | `account_id`, `id` | Full refresh |
| `pages_projects` | `GET /accounts/{id}/pages/projects` | `id` | Full refresh |
| `r2_buckets` | `GET /accounts/{id}/r2/buckets` | `account_id`, `name` | Full refresh |
| `load_balancers` | `GET /zones/{id}/load_balancers` | `id` | Full refresh |
| `zone_rulesets` | `GET /zones/{id}/rulesets` | `zone_id`, `id` | Full refresh |
| `audit_logs` | `GET /accounts/{id}/audit_logs` | `id` | Incremental on `when` |

- Cloudflare answers every list in the same envelope (`success`, `errors`, `result`, `result_info`); records come from `result`, error text from the `errors` array, and lists are paged with `page` and `per_page` until `result_info` says the last page was read.
- DNS records, load balancers and rulesets are read for each zone; members, Workers scripts, Pages projects, R2 buckets and audit logs for each account.
- Audit logs are asked for oldest first with `since` (the saved cursor less **Minutes to read again**, or the start date) and `before` (the time the sync started).
- Left out for now: analytics (GraphQL), logs (Logpush), firewall events, Workers KV contents and R2 object listings, billing.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (5,691 rows over 10 streams), new and changed data, and an incremental sync (3,311 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Cloudflare's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Cloudflare account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
