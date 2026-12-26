# Inlet source: Acuity Scheduling

Reads the appointments, calendars, appointment types and intake forms of an [Acuity Scheduling](https://acuityscheduling.com) account into a warehouse, through Acuity's REST API (`https://acuityscheduling.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Acuity Scheduling's API documentation, in the shape it documents. This source has **not been run against a real Acuity Scheduling account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-acuity-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Acuity Scheduling**, and fill in the form.

## Signing in

1. **User ID** and **API key**: in Acuity Scheduling, **Integrations → API → View credentials**. They are sent as basic sign-in.

**Test source** reads your account (`GET /api/v1/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| User ID | required | Your numeric user ID: in Acuity Scheduling, Integrations → API → View credentials. |
| API key | required | Kept in Studio's keystore. The API key on the same page. The user ID and key are sent as basic sign-in. |
| Start date | none | Read appointments on or after this day (YYYY-MM-DD). Empty for the last two years. |
| Days ahead | `180` | How many days of booked appointments ahead of today to read. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `appointments` | `id` |  | Read by 30-day windows of appointment day; labels and form answers as JSON |
| `calendars` | `id` |  |  |
| `appointment_types` | `id` |  |  |
| `forms` | `id` |  | Intake form fields as JSON |

Appointments are read from the start date (or two years back) to the number of days ahead you set, one 30-day window a request, and read whole on each sync since a booking can change at any time. Acuity leaves cancelled appointments out of this list, so they are not read. Times are written in UTC.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
