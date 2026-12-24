# Inlet source: Campaign Monitor

A **Campaign Monitor** source for [Rosetta Inlet](../core): reads clients, lists, segments, templates, sent campaigns, campaign summaries, opens, clicks and bounces, active and unsubscribed subscribers, and suppression lists of a [Campaign Monitor](https://www.campaignmonitor.com) account through Campaign Monitor's **API v3.3** (`https://api.createsend.com/api/v3.3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the format cannot say: the clients to read come either from the **Client IDs** setting or from the account's client list, and each client's details are read one by one. That answer also holds the client's own API key, so the hook keeps only the basic details and never writes a key to the warehouse. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Campaign Monitor's API reference, in the shape it documents. This source has **not been run against a real Campaign Monitor account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-campaign-monitor-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Campaign Monitor**, and fill in the form.

## Signing in

Campaign Monitor takes an **API key**, sent as the user name of HTTP Basic sign-in with a dummy password, as Campaign Monitor's API asks.

1. In Campaign Monitor, click your profile picture → **Account settings → API keys**.
2. **Show API key** and copy it. The same page lists each client's **Client ID**.
3. Paste the key into the form.

An account (agency) API key reads every client of the account. A client's own API key reads that client only and may not list the account's clients, so with such a key fill in **Client IDs** too. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | From Account settings → API keys. Kept in Studio's keystore. |
| Client IDs | empty | The client IDs to read, separated by commas. Empty to read every client the key sees. Needed with a client's own API key. |
| Start date | none | Read campaigns sent, and subscribers, opens, clicks and bounces dated, on or after this day (YYYY-MM-DD). Empty for all history. |
| Days of campaign activity | `60` | On incremental syncs, opens, clicks and bounces are read for campaigns sent up to this many days before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `clients` | `GET /clients.json`, then `GET /clients/{id}.json` | `client_id` | Full refresh |
| `lists` | `GET /clients/{id}/lists.json` | `list_id` | Full refresh |
| `segments` | `GET /clients/{id}/segments.json` | `segment_id` | Full refresh |
| `templates` | `GET /clients/{id}/templates.json` | `template_id` | Full refresh |
| `campaigns` | `GET /clients/{id}/campaigns.json` | `campaign_id` | Incremental on `sent_date` |
| `campaign_summaries` | `GET /campaigns/{id}/summary.json` | `campaign_id` | Full refresh |
| `campaign_opens` | `GET /campaigns/{id}/opens.json` | `campaign_id`, `list_id`, `email_address`, `date` | Incremental on `date` |
| `campaign_clicks` | `GET /campaigns/{id}/clicks.json` | `campaign_id`, `list_id`, `email_address`, `date`, `url` | Incremental on `date` |
| `campaign_bounces` | `GET /campaigns/{id}/bounces.json` | `campaign_id`, `list_id`, `email_address`, `date` | Incremental on `date` |
| `subscribers` | `GET /lists/{id}/active.json` | `list_id`, `email_address` | Incremental on `date` |
| `unsubscribed_subscribers` | `GET /lists/{id}/unsubscribed.json` | `list_id`, `email_address` | Incremental on `date` |
| `suppression_list` | `GET /clients/{id}/suppressionlist.json` | `client_id`, `email_address` | Full refresh |

- Paged lists are read 1,000 to a page (`page=1, 2, ...`, `pagesize=1000`) until `PageNumber` reaches `NumberOfPages`. Lists, segments and templates come whole in one answer.
- **Campaigns** are sent campaigns only (not drafts or scheduled ones), asked for with `sentFromDate=<day of the cursor>`, oldest first. Records older than the saved cursor are dropped.
- **Opens, clicks and bounces** are asked for with `date=<cursor, to the minute>`, ordered by date, for each sent campaign. On an incremental sync only campaigns sent within **Days of campaign activity** before the saved cursor are asked about, so a sync does not ask about every campaign ever sent; opens of older campaigns are read again on a full refresh. They have no ID, so their key is made of the campaign, list, address and time (and the link, for clicks).
- **Summaries** (recipients, opens, unique opens, clicks, unsubscribes, bounces, spam complaints, forwards) are read for every sent campaign since the start date on each sync, because they keep changing.
- **Subscribers** are a list's active subscribers, by the time they became active; Campaign Monitor's `date` filter is a day and gives active subscribers *after* that day, so the day before the cursor is asked for and older records dropped. A subscriber whose details change without a new subscribe date is read again only on a full refresh. Custom field values are kept as Campaign Monitor sends them, a JSON list of `{ Key, Value }`; tracking and SMS consent are asked for too.
- **Times**: Campaign Monitor writes times with no time zone, in the client's own time zone. They are kept as written and labelled UTC; the client's time zone is in `clients.time_zone`.
- Rate limits (HTTP 429) are waited out and retried; Campaign Monitor documents them for its transactional endpoints only.
- Left out for now: draft and scheduled campaigns, campaign recipients, unsubscribes and spam complaints per campaign, unconfirmed, bounced and deleted subscribers, list custom field definitions, list statistics, and transactional email.

## Tests

- `npm test`: the config has no problems, Basic sign-in with the key and a dummy password, error texts, the Client IDs setting, the `sentFromDate`, minute and day date filters, page numbers and the last-page stop, the activity-days rule for campaign reports, row mapping and times, the clients hook (never keeping a client's key), **Test source** (signed in, with client IDs, a refused key, an empty key, an unknown client, a client key that may not list clients), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2 clients, 3 lists, 40 sent campaigns, 2,530 active and 55 unsubscribed subscribers, one campaign opened 1,100 times, clicks, bounces and suppression lists, with page paging, date filters and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (4,403 rows over 12 streams), a new campaign with opens, clicks and a bounce, late opens of an older campaign, new subscribers, an unsubscribe and a suppressed address, and an incremental sync (36 rows in the incremental streams; 113 in all, the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Campaign Monitor's own API reference (API v3.3), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Campaign Monitor account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
