# Inlet source: Adyen

An **Adyen** source for [Rosetta Inlet](../core): reads company and merchant accounts, stores, payment terminals, terminal actions, webhooks, payment method settings and, if you choose, users and API credentials of an Adyen account through the **Adyen Management API** (v3, `https://management-test.adyen.com/v3` or `https://management-live.adyen.com/v3`), and, for a balance platform, its transactions and transfers through the **Adyen Transfers API** (v4, `https://balanceplatform-api-<test or live>.adyen.com/btl/v4`).

> **Payments are not here.** Adyen's APIs have no list of payments: Adyen sends payments to you as webhooks and in reports (the settlement details and payment accounting reports, downloaded from the Customer Area or by report webhook). This source reads what Adyen's REST APIs can list: the account setup, and the balance platform's transactions and transfers.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the APIs with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Adyen's API reference, in the shape it documents. This source has **not been run against a real Adyen account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-adyen-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Adyen**, and fill in the form.

## Signing in

The Management API takes the **API key** of an **API credential** in the `X-API-Key` header. Test and live are separate: a key from the test Customer Area (`ca-test.adyen.com`) works only on the test endpoints, a live key only on the live ones.

1. Pick the **Environment**: `test` or `live`.
2. In the Customer Area, **Developers → API credentials**. Best make a new credential for Inlet: **Create new credential → Web service user**, at company level (`ws@Company.YourCompany`) to read the company and all its merchant accounts.
3. Under **Permissions → Roles**, give it the read roles of the streams you sync: **Management API—Account read** (companies, merchant accounts), **Management API—Stores read** (stores), **Management API—Terminal actions read** (terminals, terminal actions), **Management API—Webhooks read** (webhooks) and **Management API—Payment methods read** (payment method settings). Adyen lets a credential read users only with **Management API—Users read and write**, and API credentials only with **Management API—API credentials read and write**; give those only if you switch on **Read users and API credentials**.
4. **Server settings → Authentication → Generate API key**, copy it at once, and **Save changes**.
5. Set **Credential level** to `merchant` if the credential belongs to a merchant account instead of the company; such a credential cannot read company-level lists, so the company streams are left out.

**Test source** asks for the credential's own details (`GET /me`), which any Management API role may read, and says which credential it signed in as. It fails with a clear message when the key is refused, or when a merchant-level credential is used with **Credential level** `company`.

**Balance platform (optional).** For Adyen for Platforms, business accounts or issuing, fill in the **Balance platform** ID to also read its transactions and transfers. The Transfers API needs a role that Adyen sets up for you, usually on the balance platform's own API credential (`ws@BalancePlatform.YourBalancePlatform`): paste its key as **Balance platform API key**, or leave that empty to use the first key.

Both keys are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `test` | `test` or `live`. |
| API key | required | A Management API credential's key. Kept in Studio's keystore. |
| Credential level | `company` | `company` or `merchant`. With `merchant`, the company streams are left out. |
| Read users and API credentials | off | Adds `company_users`, `merchant_users`, `company_api_credentials`, `merchant_api_credentials`. Needs the read and write roles named above. |
| Balance platform | none | The balance platform's ID. Adds `transactions` and `transfers`. |
| Balance platform API key | none | Empty to use the API key above. Kept in Studio's keystore. |
| Start date | none | Read transactions and transfers created from this day (YYYY-MM-DD). Empty for the last 90 days. The other streams are always read whole. |
| Days to read again | `3` | Each incremental sync also reads transactions and transfers created this many days before the saved cursor, since a pending transaction is booked later and a transfer's status changes. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `companies` (company level) | `GET /companies` | `id` | Full refresh |
| `merchant_accounts` | `GET /merchants` | `id` | Full refresh |
| `stores` | `GET /stores` | `id` | Full refresh |
| `terminals` | `GET /terminals` | `id` | Full refresh |
| `terminal_actions` (company level) | `GET /companies/{companyId}/terminalActions` | `id` | Full refresh |
| `company_webhooks` (company level) | `GET /companies/{companyId}/webhooks` | `id` | Full refresh |
| `merchant_webhooks` | `GET /merchants/{merchantId}/webhooks` | `id` | Full refresh |
| `payment_methods` | `GET /merchants/{merchantId}/paymentMethodSettings` | `id` | Full refresh |
| `company_users` (company level, if chosen) | `GET /companies/{companyId}/users` | `id` | Full refresh |
| `merchant_users` (if chosen) | `GET /merchants/{merchantId}/users` | `id` | Full refresh |
| `company_api_credentials` (company level, if chosen) | `GET /companies/{companyId}/apiCredentials` | `id` | Full refresh |
| `merchant_api_credentials` (if chosen) | `GET /merchants/{merchantId}/apiCredentials` | `id` | Full refresh |
| `transactions` (balance platform) | `GET /transactions` (Transfers API) | `id` | Incremental on `creation_date` |
| `transfers` (balance platform) | `GET /transfers` (Transfers API) | `id` | Incremental on `created_at` |

- **Paging** (Management API): `pageNumber` from 1 and `pageSize=100` (the most), until `pagesTotal` or a short page. Terminal actions come without `pagesTotal`, so a short page ends them. A merchant account with no webhooks or users answers 204 with no body, which is read as none.
- **Per company and per merchant account**: terminal actions, company webhooks, company users and company API credentials are read for each company in `companies`; merchant webhooks, payment method settings, merchant users and merchant API credentials for each merchant account in `merchant_accounts`. Each row has `company_id` or `merchant_id`. Merchant webhooks do not include the company's webhooks (those are in `company_webhooks`).
- **Transactions and transfers** are asked for oldest first (`sortOrder=asc`) for the balance platform, 100 a page, in windows of 30 days (`createdSince`, `createdUntil`; Adyen allows transfers at most 6 months at a time), from the saved cursor less **Days to read again** (or the start date, or 90 days back) to the time the sync started; next pages follow the `_links.next` address. Both ends of a window are inclusive, so a record at a window's end is kept once. Amounts are `amount_value` in minor units (cents) and `amount_currency`.
- Store addresses become columns (`address_line1`, `city`, `postal_code`, `country` ...). Terminal assignment becomes `company_id`, `merchant_id`, `store_id` and `assignment_status`. Data centers, connectivity, installed apps, split configuration, webhook settings, roles, countries and currencies, transfer counterparties, category data, balances and events are JSON. An API credential's allowed origins become a list of domains; `client_key` is the public client key, not the API key, and no API key or webhook password is ever read.
- Times are timestamps with a time zone. A terminal's `last_activity_at` and `last_transaction_at` are empty when more than 14 days ago, as Adyen documents.
- Rate limits (HTTP 429) and server errors are retried with a growing wait, using Retry-After when sent. Adyen limits terminal and store requests in the live environment.
- Left out: payments, refunds, captures and disputes (no list API; webhooks and reports), reports themselves, payout settings, split configurations, billing entities, shipping locations, terminal orders, models, products, logos, themes, terminal settings, Android apps and certificates, and the balance platform's account holders and balance accounts (the Configuration API).

## Tests

- `npm test`: the config has no problems, both environments' hosts, the API key header and the balance platform key (or the same key), error texts in Adyen's problem shape (and its older `message` shape), the streams per credential level, users choice and balance platform, paging, the transactions and transfers windows, next links and look-back, row mapping, **Test source** (signed in, refused key, a merchant-level credential with the wrong level and the right one, a missing key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2 companies, 120 merchant accounts, 340 stores, 260 terminals, 150 terminal actions, 94 webhooks, 667 payment method settings (130 of one merchant account, on two pages), 178 users, 14 API credentials, 1,200 transactions and 800 transfers over 100 days, with one 429 and 204 answers for merchant accounts without webhooks or users) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (3,825 rows over 14 streams), new and changed data, and an incremental sync (43 transactions and 29 transfers, a booked transaction and a refused transfer among them; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Adyen's own API reference and the OpenAPI definitions Adyen publishes for its Management API v3 and Transfers API v4, in the shape they document; it was not captured from a real account.
- **Not tested against a real Adyen account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
