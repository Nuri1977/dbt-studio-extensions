# Inlet source: Zoho Books

A **Zoho Books** source for [Rosetta Inlet](../core): reads the contacts, invoices, bills, items, customer payments, expenses and chart of accounts of a Zoho Books organization through the **Zoho Books API v3** (`https://www.zohoapis.<data center>/books/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zoho's API documentation, in the shape it documents. This source has **not been run against a real Zoho account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zoho-books-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zoho Books**, and fill in the form.

## Signing in

Zoho Books signs in with OAuth through a **Self Client**:

1. Open the Zoho API Console of your data center (`api-console.zoho.com`, `.eu`, `.in` ...) → **Add Client → Self Client**, and copy its **client ID** and **client secret**.
2. On the Self Client's **Generate Code** tab, enter the scopes `ZohoBooks.settings.READ,ZohoBooks.contacts.READ,ZohoBooks.invoices.READ,ZohoBooks.bills.READ,ZohoBooks.customerpayments.READ,ZohoBooks.expenses.READ,ZohoBooks.accountants.READ`, pick a duration and create a grant code.
3. Exchange the grant code for a refresh token within its few minutes: `POST https://accounts.zoho.<data center>/oauth/v2/token` with `grant_type=authorization_code`, the client ID and secret, and `code=<grant code>`. The answer's `refresh_token` is what goes in the form; it does not run out.
4. **Organization ID**: in Zoho Books, click the organization name at the top right; the ID is listed beside it.

**Test source** opens the organization (`GET /organizations/<id>`). The client secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Data center | required | Where your Zoho account is hosted: the end of the address you sign in at (books.zoho.com is us, books.zoho.eu is eu, books.zoho.in is in, books.zoho.com.au is au, books.zoho.jp is jp, books.zohocloud.ca is ca, books.zoho.sa is sa, books.zoho.uk is uk, books.zoho.com.cn is cn). |
| Client ID | required | The client ID of a Self Client made in the Zoho API Console (api-console.zoho.<your data center> → Add Client → Self Client). |
| Client secret | required | Kept in Studio's keystore. The Self Client's client secret (Client Secret tab). |
| Refresh token | required | Kept in Studio's keystore. A refresh token for the Self Client, made from a grant code with the scopes ZohoBooks.settings.READ, ZohoBooks.contacts.READ, ZohoBooks.invoices.READ, ZohoBooks.bills.READ, ZohoBooks.customerpayments.READ, ZohoBooks.expenses.READ and ZohoBooks.accountants.READ (see the README). It reads what the Zoho user who made it can see. |
| Organization ID | required | The ID of the Zoho Books organization to read: in Zoho Books, click the organization name at the top right; the ID is listed beside it. |
| Start date | none | Read contacts, invoices, bills, payments and expenses changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `contact_id` | `last_modified_time` | Customers and vendors |
| `invoices` | `invoice_id` | `last_modified_time` |  |
| `bills` | `bill_id` | `last_modified_time` |  |
| `items` | `item_id` |  |  |
| `customer_payments` | `payment_id` | `last_modified_time` |  |
| `expenses` | `expense_id` | `last_modified_time` |  |
| `chart_of_accounts` | `account_id` |  |  |

Lists are read 200 to a page, oldest change first; each incremental sync asks for records changed after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
