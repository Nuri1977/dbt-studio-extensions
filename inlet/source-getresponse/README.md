# Inlet source: GetResponse

A **GetResponse** source for [Rosetta Inlet](../core): reads the lists, contacts, newsletters, autoresponders and custom fields of a GetResponse account through the **GetResponse API v3** (`https://api.getresponse.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from GetResponse's API documentation, in the shape it documents. This source has **not been run against a real GetResponse account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-getresponse-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → GetResponse**, and fill in the form.

## Signing in

1. **API key**: in GetResponse, **Tools → Integrations and API → API**, then **Generate API key**. It is sent in the `X-Auth-Token: api-key …` header.
2. **GetResponse MAX** only: set **API address** to your MAX address and fill in **MAX domain** (sent as `X-Domain`).

**Test source** reads your account (`GET /accounts`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In GetResponse, Tools → Integrations and API → API, then Generate API key. |
| Start date | none | Read contacts added on or after this day (YYYY-MM-DD). Empty for all of them. |
| API address | `https://api.getresponse.com/v3` | Leave as it is for GetResponse. For GetResponse MAX, https://api3.getresponse360.com/v3 (US) or https://api3.getresponse360.pl/v3 (EU), with your domain below. |
| MAX domain | none | GetResponse MAX only: your account domain, sent in the X-Domain header. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `campaigns` | `campaign_id` |  | Your lists (GetResponse calls them campaigns) |
| `contacts` | `contact_id` | `created_on` | Oldest first; the list as columns |
| `newsletters` | `newsletter_id` |  | Send numbers as JSON |
| `autoresponders` | `autoresponder_id` |  | Trigger settings and numbers as JSON |
| `custom_fields` | `custom_field_id` |  |  |

GetResponse filters contacts by the day they were added, so an incremental sync reads again from the day before the newest contact it has read; the warehouse keeps one row a contact. Changes to contacts already read show on a full refresh.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
