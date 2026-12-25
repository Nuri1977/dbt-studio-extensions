# Inlet source: Drip

A **Drip** source for [Rosetta Inlet](../core): reads the subscribers, email series campaigns, single-email campaigns (broadcasts) and workflows of a Drip account through the **Drip REST API v2** (`https://api.getdrip.com/v2/<account ID>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Drip's API documentation, in the shape it documents. This source has **not been run against a real Drip account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-drip-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Drip**, and fill in the form.

## Signing in

1. **API token**: in Drip, **User Settings → User Info → API Token**. It is sent as the user name of HTTP basic sign-in, with an empty password.
2. **Account ID**: the number in your Drip address (`www.getdrip.com/<account ID>/dashboard`).

**Test source** reads the account (`GET /v2/accounts/<account ID>`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. Your Drip API token: User Settings → User Info → API Token. Sent as the user name of HTTP basic sign-in. |
| Account ID | required | The number in your Drip address (www.getdrip.com/<account ID>/dashboard), or Settings → General Info. |
| Start date | none | Read subscribers who joined on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. The other streams are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `subscribers` | `id` | `created_at` | Active and unsubscribed, from `subscribed_after`, 1,000 a page |
| `campaigns` | `id` |  | Email series campaigns of every status |
| `broadcasts` | `id` |  | Single-email campaigns of every status |
| `workflows` | `id` |  |  |

Subscribers are asked for from the start date, or the newest `created_at` already read, oldest first; later changes to a subscriber are picked up on a full refresh. Left out for now: events, orders, tags as a list and custom field names.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
