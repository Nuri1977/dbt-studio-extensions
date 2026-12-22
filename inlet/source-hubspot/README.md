# Inlet source: HubSpot

A **HubSpot** source for [Rosetta Inlet](../core): reads CRM records (contacts, companies, deals, tickets, products, line items, quotes, calls, emails, meetings, notes, tasks and your custom objects), owners and pipelines into any Inlet destination, with the columns and types of the account's own properties.

It talks to HubSpot's CRM API (`https://api.hubapi.com/crm/v3`) with Node's own `fetch`, so it bundles no HubSpot library. The token is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hubspot-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → HubSpot**.

## Signing in

- **Access token** (simplest): in HubSpot, create a private app (Settings → Integrations → Private apps; in newer accounts Development → Legacy apps) or a service key, give it read scopes for what you want to read, and paste its token (`pat-...`). Scopes: `crm.objects.contacts.read` (contacts and engagements), `crm.objects.companies.read`, `crm.objects.deals.read`, `tickets`, `e-commerce` (products, line items), `crm.objects.quotes.read`, `crm.objects.owners.read`, `crm.schemas.custom.read` and `crm.objects.custom.read` for custom objects.
- **OAuth refresh token**: a public app's client ID and secret and a refresh token from its install. Access tokens are renewed as they run out.

An object the token has no scope for is left out, and the check names it.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | Access token | As above. |
| Objects | all standard ones | Empty reads contacts, companies, deals, tickets, products, line_items, quotes, calls, emails, meetings, notes, tasks (those the token can read), owners, pipelines and the custom objects. Custom objects by their name. |
| Include custom objects | on | Every custom object of the account, one stream each, named by its schema name. |
| Start date | all | Only records changed on or after this day. |
| Read associations | on | An `associations` JSON column with the ids of linked records: contacts → companies; deals and tickets → companies and contacts; line items → deals. |

## Streams

- **CRM objects**: one stream per object, `id` as the key, `createdAt`, `updatedAt`, `archived` and one column per property: numbers as numbers, checkboxes as true/false, dates, date-times as timestamps, everything else as text. Incremental on `updatedAt` (the object's last-modified property), read oldest first through the CRM search, with a checkpoint every 1,000 records.
- **owners** (active and archived) and **pipelines** (deals and tickets, stages as JSON): full refresh.
- An incremental read starts at the saved `updatedAt` (inclusive), so the newest record of the last sync is read again and kept once by `id`.
- HubSpot's search pages through at most 10,000 results per query; a longer read starts a new query from the last change time it reached. Only more than 10,000 records changed in the same millisecond would stop it, with a message saying so.

## Limits

- Records archived (deleted) in HubSpot are not returned by the search, so they stay in the destination until a full refresh.
- The search API allows about 5 requests a second per account; HubSpot's 429 answers are waited out and retried.
- Property history, lists, marketing emails, forms and the other non-CRM APIs are not read in this version.
- This version uses the `/crm/v3` endpoints, which HubSpot still serves next to its newer date-based versions (`/crm/objects/2026-03/...`).

## Tests

- `npm test`: value types, the spec, a read past the search limit (with a lower limit, 320 records over 7 queries, none lost), objects without a scope, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/hubspotApi.js`: the token endpoint, account details, properties of 12 objects and one custom object, the CRM search, batch association reads, owners and pipelines in the documented shape, and a 403 for quotes) through the Inlet core into a DuckDB warehouse: OAuth sign-in, a refused token, discover, a first sync (1,094 records), then new and changed records and an expired token, and an incremental sync (43 records). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real HubSpot account yet.** The recorded data follows HubSpot's documentation; a run with a real account may show properties or behaviour it does not.
