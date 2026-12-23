# Inlet source: Brevo

A **Brevo** source for [Rosetta Inlet](../core): reads contacts, lists, folders, email and SMS campaigns, email templates, senders, transactional email events, deals and companies of a Brevo account through Brevo's **API v3** (`https://api.brevo.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Brevo's API reference, in the shape it documents. This source has **not been run against a real Brevo account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-brevo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Brevo**, and fill in the form.

## Signing in

Brevo signs API requests in with an **API key**, sent in the `api-key` header.

1. In Brevo, click your profile name (top right) → **SMTP & API**, and open the **API keys** tab.
2. **Generate a new API key**, give it a name (`Rosetta Inlet`), and copy it at once: it is shown only once. An API key starts with `xkeysib-`; an SMTP key (`xsmtpsib-`) only sends mail and does not work here.
3. Paste it in the form.

If the account allows API calls only from authorized IP addresses (**Security → Authorized IPs**), add the address of the computer that runs Studio, or Brevo answers 401. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | An API key (`xkeysib-...`). Kept in Studio's keystore. |
| Start date | none | Read contacts, deals and companies changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Days of email events on the first sync | `30` | The first sync reads transactional email events of this many days back, or from the start date when it is later; later syncs go on from the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `contacts` | `GET /contacts` | `id` | Incremental on `modified_at` |
| `lists` | `GET /contacts/lists` | `id` | Full refresh |
| `folders` | `GET /contacts/folders` | `id` | Full refresh |
| `email_campaigns` | `GET /emailCampaigns` | `id` | Full refresh |
| `sms_campaigns` | `GET /smsCampaigns` | `id` | Full refresh |
| `email_templates` | `GET /smtp/templates` | `id` | Full refresh |
| `senders` | `GET /senders` | `id` | Full refresh |
| `email_events` | `GET /smtp/statistics/events` | `message_id`, `event`, `date`, `email`, `link` | Incremental on `date` |
| `deals` | `GET /crm/deals` | `id` | Incremental on `last_updated_date` |
| `companies` | `GET /companies` | `id` | Incremental on `last_updated_at` |

- Lists are read with `limit` and `offset`, oldest created first (`sort=asc`): contacts, SMS campaigns and templates 1,000 to a page, email campaigns 100, lists, folders and deals 50. Companies are read 50 to a page with `page`.
- **Contacts**, **deals** and **companies** are asked for with Brevo's `modifiedSince` (the saved cursor, or the start date). Deleted contacts, deals and companies are not listed by the API, so they stay in the warehouse.
- **Email events** are the transactional (not campaign) email events: requests, deliveries, opens, clicks, bounces, blocks, spam reports, unsubscriptions and the like. Brevo takes them by days (`startDate`, `endDate`) and at most 90 days at a time, so they are read in windows of 30 days, from the saved cursor (or, on the first sync, the start date or **Days of email events on the first sync** back, whichever is later); rows older than the saved cursor are dropped. An event has no ID of its own, so the key is the message, event, time, recipient and link (`link` is empty for events without one). Brevo keeps event history for a limited time and the API answers 5 requests a minute for events, so a long first read is slow.
- Email campaign statistics are Brevo's `globalStats`, which count events of the last 6 months; campaigns and their counts change without a change time Brevo can filter on, so campaigns are read whole. The campaign's HTML is not read (`excludeHtmlContent=true`).
- Contact, deal and company attributes are kept whole in a JSON `attributes` column, custom attributes too; the usual ones also get their own columns. List IDs and recipients are JSON. Times are timestamps with a time zone.
- Rate limits (HTTP 429) are waited out and retried, up to 8 times with a growing wait, because Brevo sends no `Retry-After`.
- Left out for now: contact attributes and segments, campaign reports by link, domain and device, aggregated and per-day SMTP reports, transactional SMS events, WhatsApp campaigns, inbound email events, CRM tasks, notes, pipelines and stages, e-commerce orders and products, webhooks, conversations and sub-accounts.

## Tests

- `npm test`: the config has no problems, the `api-key` sign-in, error texts, `modifiedSince` and sort, page and offset paging, the email event windows and their first-sync start, row mapping (statistics, sender, attributes, empty times), **Test source** (signed in, a refused key, an SMTP key, no key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,250 contacts, 60 lists, 4 folders, 120 email and 8 SMS campaigns, 15 templates, 3 senders, 4,500 email events over 45 days, 75 deals and 60 companies, with paging and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,530 rows over 10 streams), new and changed contacts, deals and companies, new events and a new list, and an incremental sync (16 rows in the incremental streams; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Brevo's own API reference (API v3), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Brevo account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
