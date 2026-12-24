# Inlet source: NetSuite

A **NetSuite** source for [Rosetta Inlet](../core): reads the customers, vendors, employees, items, accounts and transactions of a NetSuite account with **SuiteQL**, through the REST web services (`https://<account>.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Oracle NetSuite's API documentation, in the shape it documents. This source has **not been run against a real Oracle NetSuite account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-netsuite-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → NetSuite**, and fill in the form.

## Signing in

NetSuite signs in with **OAuth 2.0 client credentials (machine to machine)** and a certificate:

1. Turn on **REST Web Services** and **OAuth 2.0** (Setup → Company → Enable Features → SuiteCloud).
2. Create an integration record (Setup → Integration → Manage Integrations → New) with **Client Credentials (Machine to Machine) Grant** and the scope **REST Web Services**, and copy its **client ID**.
3. Make a key pair and certificate, for example `openssl req -new -x509 -newkey rsa:3072 -keyout private.pem -sha256 -days 730 -out public.pem -nodes` (or an EC P-256 key).
4. On **Setup → Integration → OAuth 2.0 Client Credentials (M2M) Setup**, add the certificate (`public.pem`) for the integration, an entity and a role with the **REST Web Services** and **SuiteAnalytics Workbook** permissions and the records below; copy the **certificate ID** NetSuite gives it.
5. Fill in the **account ID** (`1234567`, or `1234567_SB1` for a sandbox), the client ID, the certificate ID and the contents of `private.pem`.

Each sync signs a short JWT with the private key and exchanges it for an hour's access token. **Test source** runs a one-row SuiteQL query. The private key is kept in Studio's keystore and never sent.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your NetSuite account ID: Setup → Company → Company Information → Account ID, such as 1234567 or 1234567_SB1 for a sandbox. |
| Client ID | required | The client ID (consumer key) of an integration record with Client Credentials (machine to machine) and REST web services turned on. |
| Certificate ID | required | The ID NetSuite gave the certificate on Setup → Integration → OAuth 2.0 Client Credentials (M2M) Setup. |
| Private key | required | Kept in Studio's keystore. The private key of that certificate, as a PEM file (RSA or EC). It never leaves Studio; only the signed sign-in request does. |
| Start date | none | Read records changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `id` |  |  |
| `vendors` | `id` |  |  |
| `employees` | `id` |  |  |
| `items` | `id` |  |  |
| `accounts` | `id` |  | The chart of accounts |
| `transactions` | `id` |  | Every transaction type (invoices, bills, payments, journals ...), headers only |

Every stream is one SuiteQL query, read 1,000 rows to a page, oldest change first. SuiteQL gives times in the account's time zone, which the source cannot see, so they are written as if they were UTC, and each incremental sync reads again from a day before the newest change already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
