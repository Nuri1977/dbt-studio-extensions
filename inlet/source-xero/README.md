# Inlet source: Xero

A **Xero** source for [Rosetta Inlet](../core): reads contacts, invoices, credit notes, payments, bank transactions, accounts and items of a Xero organisation through Xero's Accounting API (`https://api.xero.com/api.xro/2.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-xero-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Xero**, and fill in the form.

## Signing in

Two ways, picked with **Sign in with**:

- `oauth`: an app in the Xero developer portal (developer.xero.com/app/manage), a refresh token from connecting it to the organisation with `offline_access` and read scopes for contacts, invoices, payments, bank transactions and settings, and the organisation's tenant ID (`GET https://api.xero.com/connections` lists it). Xero replaces the refresh token each time it is used; the sign-in hook (`hooks.js`) keeps the newest one in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.
- `client_credentials`: a Custom Connection or Single Organisation App, which reaches one organisation with its client ID and secret only (no refresh token or tenant ID). Xero charges for these.

Apps made since 2026 use Xero's granular scopes; check the app's scope list in the developer portal.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | `oauth` | oauth: a Xero app (Web app or PKCE) and a refresh token from connecting it to your organisation. client_credentials: a Custom Connection or Single Organisation App, which reaches one organisation with its client ID and secret only. |
| Client ID | required | From your app in the Xero developer portal (developer.xero.com/app/manage → your app → Configuration). |
| Client secret | required | From the same page. Kept in Studio's keystore. |
| Refresh token | none | OAuth only: the refresh token you got when you connected the app to your organisation, with offline_access and read scopes for contacts, invoices, payments, bank transactions and settings. Xero replaces it each time it is used; the source keeps the newest one, so this field does not need to change. Kept in Studio's keystore. |
| Tenant ID | none | OAuth only: the organisation's tenant ID (the tenantId that GET https://api.xero.com/connections lists). Not needed for client_credentials. |
| Start date | none | Records changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `contacts` | `GET /Contacts` | `contact_id` | `updated_at` |
| `invoices` | `GET /Invoices` | `invoice_id` | `updated_at` |
| `credit_notes` | `GET /CreditNotes` | `credit_note_id` | `updated_at` |
| `payments` | `GET /Payments` | `payment_id` | `updated_at` |
| `bank_transactions` | `GET /BankTransactions` | `bank_transaction_id` | `updated_at` |
| `accounts` | `GET /Accounts` | `account_id` | full refresh |
| `items` | `GET /Items` | `item_id` | full refresh |

- Contacts, invoices (sales and bills), credit notes, payments and bank transactions are read 1,000 to a page, oldest change first, and incremental by `UpdatedDateUTC` (the `If-Modified-Since` header). Accounts and items are small and read in full.
- Xero's JSON dates look like `/Date(1735689600000+0000)/`; the hook `xeroDate` turns them into timestamps and days. `line_items`, `addresses`, `phones`, `balances` and `allocations` are JSON.
- Xero allows 60 requests a minute per organisation; rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Xero's token endpoint (a new refresh token on every refresh, the old one refused afterwards) and 1,500 contacts (two pages), 2,200 invoices (three pages), 40 credit notes, 900 payments, 350 bank transactions, 60 accounts and 45 items, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (5,095 rows over 7 streams), new and changed data, and an incremental sync (new and changed records signed in with the kept refresh token only (the pasted one no longer works)). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Xero's own API reference, in the shape it documents; it was not captured from a real organisation.
- **Not tested against a real Xero organisation yet**, and not yet run in the desktop app. A run with a real organisation may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
