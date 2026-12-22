# Inlet source: Google Analytics 4

A **Google Analytics 4** source for [Rosetta Inlet](../core): reads daily reports of one or more GA4 properties through the Google Analytics Data API (`runReport`) into any Inlet destination: a daily overview, traffic sources, pages, devices, locations and events, and reports you define from any dimensions and metrics, custom ones included.

It talks to the Data API with Node's own `fetch` and signs the service account's token request with Node's own crypto, so it bundles no Google library. The key is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-google-analytics-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Google Analytics 4**.

## Signing in

- **Service account key** (best): in Google Cloud, switch on the Google Analytics Data API, make a service account and a JSON key for it, and paste the whole key file. In GA4, add the service account's email as a **Viewer** (Admin → Property access management). If it is missing, the check names the email to add.
- **OAuth refresh token**: an OAuth client ID and secret, and a refresh token for a user who can see the property, with the `https://www.googleapis.com/auth/analytics.readonly` scope.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | Service account key | As above. |
| Property IDs | none | Required. The numeric property IDs (Admin → Property details), not the `G-` measurement ID. |
| Start date | none | Required. Reports from this day. |
| End date | today | |
| Days to read again | 3 | GA4 keeps processing a day for up to 48 hours, so each incremental sync reads this many days before the last one again. |
| Days per request | 30 | |
| Reports | all | Which built-in reports to offer. |
| Custom reports | none | More tables: a name, dimensions (up to 8 besides the date) and metrics (up to 10), by API name, for example `landingPage`, `customEvent:plan`, `keyEvents`. They are checked against the property's metadata. |

## Streams

| Stream | Dimensions | Metrics |
|---|---|---|
| `daily_overview` | date | total users, active users, new users, sessions, engaged sessions, views, events, key events, total revenue, average session duration |
| `traffic_sources` | date, session source, medium, campaign | sessions, users, new users, engaged sessions, engagement rate, average session duration, views, key events, revenue |
| `pages` | date, host name, page path | views, users, engagement duration, bounce rate, key events |
| `devices` | date, device category, operating system, browser | sessions, users, new users, engaged sessions, views |
| `locations` | date, country, region, city | sessions, users, new users, engaged sessions |
| `events` | date, event name | event count, users, event value, events per user |

- Every row has `property_id`; the key is the property and all the dimensions, the cursor is the date. Column names are snake case (`sessionSource` → `session_source`, `customEvent:plan` → `custom_event_plan`).
- Integer metrics are whole numbers; rates, durations (seconds) and money are numbers.
- GA4 applies its own rules to reports: sampling on very large ranges, `(other)` rows when a report has too many distinct values, and thresholds that hide small numbers when Google signals are on. The numbers are what the Data API returns, which can differ slightly from the GA4 screens.

## Tests

- `npm test`: names and values, the reports' limits, paging, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/ga4Api.js`: Google's token endpoint, which checks the service account's signed request against the test key, property metadata with custom definitions, and `runReport` answering in the documented shape) through the Inlet core into a DuckDB warehouse: sign-in with a service account key, a property the account cannot see, discover with a custom report, a first sync of 14 days of two properties (1,456 rows), then yesterday's numbers changed, and an incremental sync (312 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real GA4 property yet.** The recorded data follows Google's documentation; a run with a real property may show fields or behaviour it does not.
