# Inlet source: Cliniko

Reads the patients, appointments, invoices, practitioners, businesses and appointment types of a [Cliniko](https://www.cliniko.com) practice into a warehouse, through Cliniko's REST API (`https://api.<region>.cliniko.com/v1`).

Patient records are health data. Sync them only into a warehouse you are allowed to keep them in, and pick only the streams you need.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Cliniko's API documentation, in the shape it documents. This source has **not been run against a real Cliniko account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-cliniko-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Cliniko**, and fill in the form.

## Signing in

1. **API key**: in Cliniko, open your name → **My Info → Manage API keys**, and add a key. Its last part (for example `-au1` or `-uk2`) says which Cliniko region the source calls, so paste it whole. It reads what your user can see.

**Test source** reads your own user. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Your API key: in Cliniko, My Info → Manage API keys → Add an API key. Its last part (for example -au1 or -uk2) says which Cliniko region to call. It reads what your user can see, patient records included. |
| Start date | none | Read patients, appointments and invoices changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `patients` | `id` | `updated_at` | Patients, with phone numbers as JSON |
| `appointments` | `id` | `updated_at` | Individual appointments, with the ids of their patient, practitioner, business and type |
| `invoices` | `id` | `updated_at` | Invoices, with their totals and the appointment they bill |
| `practitioners` | `id` |  | Practitioners |
| `businesses` | `id` |  | Businesses (locations) of the practice |
| `appointment_types` | `id` |  | Appointment types |

Patients, appointments and invoices are read with Cliniko's `updated_at` filter from an hour before the last change read, so each sync reads only what changed; the other streams are small and read whole. Lists are read 100 rows a page, following `links.next`. Ids are kept as text, as Cliniko sends them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
