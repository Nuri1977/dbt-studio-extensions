# Inlet source: Paylocity

A **Paylocity** source for [Rosetta Inlet](../core): reads the employees, their job and pay details, their earnings and the company code lists of a Paylocity company through the **Paylocity Web Link API** (`https://api.paylocity.com`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Paylocity's API documentation, in the shape it documents. This source has **not been run against a real Paylocity account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paylocity-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Paylocity**, and fill in the form.

## Signing in

1. Paylocity gives API access per company: once the Web Link API integration is set up for your company, Paylocity sends your administrator a **client ID and secret**. The secret is renewed each year.
2. **Company ID**: the short code Paylocity shows beside the company name.
3. **Environment**: production, or sandbox for Paylocity's test company.

The credentials are exchanged for a token (scope `WebLinkAPI`) at `/IdentityServer/connect/token`. **Test source** reads the first employee. The client secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `production` | production for your live company (api.paylocity.com), or sandbox for the test company Paylocity gives you (apisandbox.paylocity.com). |
| Client ID | required | The client ID of your Paylocity Web Link API credentials. Paylocity sends these to your company administrator once the API integration is set up for your company. |
| Client secret | required | Kept in Studio's keystore. The client secret of those credentials. Paylocity has it renewed each year. |
| Company ID | required | Your Paylocity company ID, as Paylocity shows it beside the company name. |
| Code lists | `costcenter1,costcenter2,costcenter3,deductions,earnings,taxes,paygrade,positions` | The company code lists to read, separated by commas, such as costcenter1, costcenter2, costcenter3, deductions, earnings, taxes, paygrade, positions. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `employees` | `employee_id` |  | Ids and status only |
| `employee_details` | `employee_id` |  | One request per employee; job, pay rate and work address, no tax or personal ID fields |
| `earnings` | `employee_id`, `earning_code`, `start_date` |  | One request per employee |
| `company_codes` | `code_type`, `code` |  | The code lists named in the settings |

Every stream is read whole on each sync. Employee details and earnings take one request per employee, so a large company's sync takes a while.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
