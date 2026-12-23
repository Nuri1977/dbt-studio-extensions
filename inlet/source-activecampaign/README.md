# Inlet source: ActiveCampaign

An **ActiveCampaign** source for [Rosetta Inlet](../core): reads contacts, list subscriptions, deals, pipelines, deal stages, accounts, lists, tags, campaigns, automations and users of an ActiveCampaign account through ActiveCampaign's **API v3** (`https://<account>.api-us1.com/api/3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from ActiveCampaign's developer reference, in the shape it documents. This source has **not been run against a real ActiveCampaign account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-activecampaign-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ActiveCampaign**, and fill in the form.

## Signing in

ActiveCampaign signs API requests in with a user's **API key**, sent in the `Api-Token` header, at the account's own **API URL**.

1. In ActiveCampaign, open **Settings** (bottom left) → **Developer**.
2. Under **API Access**, copy the **URL** (like `https://acme.api-us1.com`) and the **Key**.
3. In the form, paste both. The account name alone (`acme`) or the address you use in the browser (`acme.activehosted.com`) works for the URL too.

Each user has their own key, and the API returns what that user may see: use an admin's key to read the whole account. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API URL | required | From **Settings → Developer**, like `https://acme.api-us1.com`. The account name or the `activehosted.com` address works too. |
| API key | required | From **Settings → Developer**. Kept in Studio's keystore. |
| Start date | none | Read contacts and deals changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `contacts` | `GET /contacts` | `id` | Incremental on `udate` |
| `contact_lists` | `GET /contactLists` | `id` | Full refresh |
| `deals` | `GET /deals` | `id` | Incremental on `mdate` |
| `pipelines` | `GET /dealGroups` | `id` | Full refresh |
| `deal_stages` | `GET /dealStages` | `id` | Full refresh |
| `accounts` | `GET /accounts` | `id` | Full refresh |
| `lists` | `GET /lists` | `id` | Full refresh |
| `tags` | `GET /tags` | `id` | Full refresh |
| `campaigns` | `GET /campaigns` | `id` | Full refresh |
| `automations` | `GET /automations` | `id` | Full refresh |
| `users` | `GET /users` | `id` | Full refresh |

- Lists are read 100 to a page (`limit=100`, ActiveCampaign's most) with `offset`. Contacts are read in order of id and paged with `id_greater`, which ActiveCampaign recommends for large accounts.
- **Contacts** and **deals** are asked for with `filters[updated_after]`. ActiveCampaign takes a day there and reads it in the account's time zone, so the connector asks from the day before the saved cursor (or the start date) and drops rows older than it. A contact's `udate` moves when the contact, its lists, tags, fields, score, notes or tasks change. Deleted contacts are not listed by the API, so they stay in the warehouse.
- `contact_lists` holds one row per contact and list, with the status (`0` unconfirmed, `1` active, `2` unsubscribed, `3` bounced), the subscribe time (`sdate`) and the unsubscribe time (`udate`). The API has no filter for changed subscriptions, so it is read whole.
- Campaign and automation counts (opens, clicks, contacts entered ...) change without a change time, so those streams are read whole. `lists` holds email and SMS lists (`filters[channel]=all`).
- ActiveCampaign sends ids, counts and flags as text; ids and counts become integer columns, and flags stay integers (`1` or `0`). A deal's `value` is in cents. Dates written as `0000-00-00` are null. Times are timestamps with a time zone.
- Rate limits (5 requests a second per account; HTTP 429 with `Retry-After`) are waited out and retried.
- Left out for now: custom field values (contact, deal and account), contact tags, notes, tasks, deal activities, scores, messages, forms, goals, e-commerce (Deep Data) orders, customers and connections, site and event tracking, and SMS.

## Tests

- `npm test`: the config has no problems, the API URL setting, the `Api-Token` sign-in, error texts, the `filters[updated_after]` day, `id_greater` and offset paging, dropping older rows, row mapping (text numbers, zero dates), **Test source** (signed in, a refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 260 contacts, 300 list subscriptions, 140 deals, 2 pipelines, 7 stages, 45 accounts, 6 lists, 130 tags, 25 campaigns, 12 automations and 4 users, with paging, a contact changed late on 31 December in the account's zone, and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (880 rows over 11 streams), new and changed contacts and deals, new subscriptions and an account, and an incremental sync (9 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from ActiveCampaign's own developer reference (API v3), in the shape it documents; it was not captured from a real account.
- **Not tested against a real ActiveCampaign account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
