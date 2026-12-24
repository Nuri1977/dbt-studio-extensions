# Inlet source: Personio

A **Personio** source for [Rosetta Inlet](../core): reads the people, employments, attendance periods, absence periods and absence types of a Personio company through the **Personio API v2** (`https://api.personio.de/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Personio's API documentation, in the shape it documents. This source has **not been run against a real Personio account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-personio-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Personio**, and fill in the form.

## Signing in

1. **API credentials**: in Personio, **Settings → Integrations → API credentials → Generate new credentials**, with read access to persons, employments, attendances and absences. Copy the **Client ID** and **Client secret** (the secret is shown once).
2. The source trades them for an access token at `POST /v2/auth/token` and renews it when it runs out.

**Test source** reads the first person (`GET /persons`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The Client ID of API credentials: Settings → Integrations → API credentials. |
| Client secret | required | Kept in Studio's keystore. The Client secret shown with it, once, when the credentials are made. |
| Start date | none | Read people and attendance periods changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `persons` | `id` | `updated_at` | Changed on or after the start date; custom attributes as JSON |
| `employments` | `id` |  | Read for each person |
| `attendance_periods` | `id` | `updated_at` | Changed on or after the start date |
| `absence_periods` | `id` |  |  |
| `absence_types` | `id` |  |  |

Lists are read 50 to a page, following each answer's next link. Each incremental sync asks for people and attendance periods changed since a day before the newest change already read; employments are read again for every person.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
