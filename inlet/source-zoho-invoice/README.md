# Inlet source: Zoho Invoice

A **Zoho Invoice** source for [Rosetta Inlet](../core): reads the contacts, invoices, estimates, items, customer payments and expenses of a Zoho Invoice organization through the **Zoho Invoice API v3** (`https://www.zohoapis.<data center>/invoice/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Zoho's API documentation, in the shape it documents. This source has **not been run against a real Zoho account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zoho-invoice-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zoho Invoice**, and fill in the form.

## Signing in

1. In the Zoho API Console for your data center (api-console.zoho.com, .eu, .in and so on), **Add Client → Self Client**, and copy its client ID and secret.
2. On the Self Client's **Generate Code** tab, make a grant code with the scopes `ZohoInvoice.settings.READ,ZohoInvoice.contacts.READ,ZohoInvoice.invoices.READ,ZohoInvoice.estimates.READ,ZohoInvoice.customerpayments.READ,ZohoInvoice.expenses.READ`.
3. Exchange it for a refresh token: `POST https://accounts.zoho.<dc>/oauth/v2/token` with `grant_type=authorization_code`, the code, the client ID and secret. Paste the `refresh_token` from the answer.
4. **Organization ID**: click the organization name at the top right of Zoho Invoice.

The access token goes in a `Zoho-oauthtoken` header and the organization in `X-com-zoho-invoice-organizationid`. **Test source** opens the organization. The client secret and refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Data center | required | Where your Zoho account is hosted: the end of the address you sign in at (invoice.zoho.com is us, invoice.zoho.eu is eu, invoice.zoho.in is in, invoice.zoho.com.au is au, invoice.zoho.jp is jp, invoice.zohocloud.ca is ca, invoice.zoho.sa is sa, invoice.zoho.uk is uk, invoice.zoho.com.cn is cn). |
| Client ID | required | The client ID of a Self Client made in the Zoho API Console (api-console.zoho.<your data center> → Add Client → Self Client). |
| Client secret | required | Kept in Studio's keystore. The Self Client's client secret (Client Secret tab). |
| Refresh token | required | Kept in Studio's keystore. A refresh token for the Self Client, made from a grant code with the scopes ZohoInvoice.settings.READ, ZohoInvoice.contacts.READ, ZohoInvoice.invoices.READ, ZohoInvoice.estimates.READ, ZohoInvoice.customerpayments.READ and ZohoInvoice.expenses.READ (see the README). It reads what the Zoho user who made it can see. |
| Organization ID | required | The ID of the Zoho Invoice organization to read: in Zoho Invoice, click the organization name at the top right; the ID is listed beside it. Sent in the X-com-zoho-invoice-organizationid header. |
| Start date | none | Read contacts, invoices, estimates, payments and expenses changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `contact_id` | `last_modified_time` | Customers and vendors |
| `invoices` | `invoice_id` | `last_modified_time` |  |
| `estimates` | `estimate_id` | `last_modified_time` |  |
| `items` | `item_id` |  |  |
| `customer_payments` | `payment_id` | `last_modified_time` |  |
| `expenses` | `expense_id` | `last_modified_time` |  |

An incremental sync asks for records changed from a minute before the newest one it has read, sorted by when they changed; the warehouse keeps one row a record. Items are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
