# Inlet source: Gusto

A **Gusto** source for [Rosetta Inlet](../core): reads the company, locations, departments, employees, jobs, contractors, pay schedules, payrolls, employees' pay in each payroll, contractor payments, time off policies, earning types, company benefits and admins of a Gusto company through the **Gusto API** (`https://api.gusto.com`, or the demo environment).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a sign-in hook ([hooks.js](hooks.js)) that keeps the refresh token Gusto replaces on every refresh. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Gusto's API reference, in the shape it documents. This source has **not been run against a real Gusto company yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gusto-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Gusto**, and fill in the form.

## Signing in

Gusto's API signs in with OAuth 2.0 through an app made in the **Gusto Developer Portal**.

1. Make an application in the Developer Portal (demo first, then production once Gusto approves it) and note its **client ID**, **client secret** and **redirect URI**.
2. Have a company admin authorize the app, swap the code for tokens (`POST /oauth/token`), and paste the **refresh token**.
3. Gusto lets each refresh token be used **once**: every refresh brings a new one. The source keeps the newest one in Studio's keystore and uses it next time, so later syncs keep working. Pasting a new refresh token starts again from that one.
4. Or pick **Access token** and paste a token that lasts two hours, for a quick try.

**Test source** asks for the token's company (`GET /v1/token_info`); when the Company UUID setting is empty, that company is used. Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Environment | `production` | `production` (api.gusto.com) or `demo` (api.gusto-demo.com). |
| Sign in with | `oauth` | A refresh token (OAuth) or a short-lived access token. |
| Client ID, Client secret, Redirect URI | | Of your Gusto app. The secret is kept in Studio's keystore. |
| Refresh token | | Kept in Studio's keystore; replaced by Gusto on every refresh. |
| Access token | | Only with **Access token**. |
| Company UUID | none | Empty to use the company the token belongs to. |
| Start date | none | Read payrolls and contractor payments from this day (YYYY-MM-DD). Empty for all history. |
| Days to read again | `45` | Each incremental sync reads payrolls, employees' pay and contractor payments again from this many days before the saved cursor, for payrolls processed late. |
| API version | `2026-12-01` | Sent as the `X-Gusto-API-Version` header. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `companies` | `GET /v1/companies/{uuid}` | `uuid` | Full refresh |
| `locations` | `/v1/companies/{uuid}/locations` | `uuid` | Full refresh |
| `departments` | `/v1/companies/{uuid}/departments` | `uuid` | Full refresh |
| `employees` | `/v1/companies/{uuid}/employees` | `uuid` | Full refresh |
| `jobs` | each employee's jobs, from the employees list | `uuid` | Full refresh |
| `contractors` | `/v1/companies/{uuid}/contractors` | `uuid` | Full refresh |
| `pay_schedules` | `/v1/companies/{uuid}/pay_schedules` | `uuid` | Full refresh |
| `payrolls` | `/v1/companies/{uuid}/payrolls` (processed) | `uuid` | Incremental on `check_date` |
| `payroll_employee_compensations` | `/v1/companies/{uuid}/payrolls/{payroll}` | `payroll_uuid`, `employee_uuid` | Incremental on `check_date` |
| `contractor_payments` | `/v1/companies/{uuid}/contractor_payments` | `uuid` | Incremental on `date` |
| `time_off_policies` | `/v1/companies/{uuid}/time_off_policies` | `uuid` | Full refresh |
| `earning_types` | `/v1/companies/{uuid}/earning_types` | `uuid` | Full refresh |
| `company_benefits` | `/v1/companies/{uuid}/company_benefits` | `uuid` | Full refresh |
| `admins` | `/v1/companies/{uuid}/admins` | `uuid` | Full refresh |

- Lists page with `page` and `per` as Gusto documents, reading its `X-Total-Pages` header.
- Payrolls and contractor payments are read in windows of at most a year (Gusto's limit on `start_date`/`end_date`), processed payrolls only, regular, off-cycle and external, with totals. Each payroll's employees' pay is read from the payroll itself.
- **Sensitive personal fields are left out**: Social Security numbers, dates of birth, home addresses, bank accounts and tax details of employees and contractors are not columns. Money is read as numbers.
- Left out for now: garnishments, employee benefits, tax forms and documents, time sheets, signatories, and reports.

## Tests

- `npm test`: 17 unit tests (the config has no problems, both ways of signing in, the replaced refresh token kept in the keystore, the company found from the token, the API version header, error text, payroll windows, paging, row mapping, **Test source**, registration) and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse, with one 429 on the way: check, refused credentials, discover, a first sync (3,695 rows over 14 streams), new and changed data, and an incremental sync (payrolls 12, employees' pay 476 and contractor payments 123 from the days read again, and the full-refresh streams read whole: 1,501 rows in all). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Gusto's own API reference, in the shape it documents; it was not captured from a real company.
- **Not tested against a real Gusto company yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
