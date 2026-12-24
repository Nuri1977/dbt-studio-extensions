# Inlet source: Constant Contact

A **Constant Contact** source for [Rosetta Inlet](../core): reads contacts, contact lists, tags, custom fields, segments, email campaigns and email campaign summaries of a [Constant Contact](https://www.constantcontact.com) account through Constant Contact's **V3 API** (`https://api.cc.email/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a small [hooks.js](hooks.js) for what the format cannot say: Constant Contact can replace the refresh token every time it gives an access token, so a sign-in hook keeps the newest one in Studio's keystore and uses it next time; and the next-page links of tags and segments are internal paths, which a template hook turns into the public `/v3` address. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Constant Contact's V3 API reference, in the shape it documents. This source has **not been run against a real Constant Contact account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-constant-contact-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Constant Contact**, and fill in the form.

## Signing in

Constant Contact's V3 API takes an OAuth2 access token. The source gets one from a **refresh token** of your own application:

1. In Constant Contact's V3 developer portal, open **My Applications → New Application**, choose the authorization code flow, and generate a **client secret**. Copy the **API key** (client ID) and the secret.
2. Authorize the application once as a user of the account, with the scopes `contact_data campaign_data offline_access` (`offline_access` is what gives a refresh token), and exchange the code at `https://authz.constantcontact.com/oauth2/default/v1/token` as Constant Contact's guide shows.
3. Paste the API key, client secret and refresh token into the form.

The source keeps the newest refresh token Constant Contact gives it (in Studio's keystore), so pasting the token once is enough even when the application is set to rotating refresh tokens. If a sync says the sign-in was refused, authorize the application again and paste the new refresh token. An application that uses the PKCE flow has no secret: leave the secret empty.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key (client ID) | required | From My Applications in the developer portal. |
| Client secret | | Kept in Studio's keystore. Empty only for a PKCE application. |
| Refresh token | required | Kept in Studio's keystore. |
| Start date | none | Read contacts and email campaigns changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Include deleted contacts | on | Also read deleted contacts (`status=all`), with `deleted_at` set, so the warehouse learns of deletions. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `contacts` | `GET /contacts` | `contact_id` | Incremental on `updated_at` |
| `contact_lists` | `GET /contact_lists` | `list_id` | Full refresh |
| `contact_tags` | `GET /contact_tags` | `tag_id` | Full refresh |
| `custom_fields` | `GET /contact_custom_fields` | `custom_field_id` | Full refresh |
| `segments` | `GET /segments` | `segment_id` | Full refresh |
| `email_campaigns` | `GET /emails` | `campaign_id` | Incremental on `updated_at` |
| `email_campaign_summaries` | `GET /reports/summary_reports/email_campaign_summaries` | `campaign_id` | Full refresh |

- **Contacts** are asked for 500 to a page with `updated_after=<cursor>`, with their custom fields, list memberships, phone numbers, street addresses, tags and notes (kept as JSON columns), and, by default, deleted contacts too. The next page comes from `_links.next.href`.
- **Email campaigns** are asked for with `after_date=<cursor>`.
- Campaign summaries hold the send, open, click, bounce and unsubscribe counts of each sent campaign; they are read whole on every sync so the counts stay current.
- Rate limits (HTTP 429) are waited out and retried. The access token is reused until shortly before it runs out, as Constant Contact asks.
- Left out for now: per-campaign activity reports (who opened or clicked), landing pages, events and SMS.

## Tests

- `npm test`: the config has no problems, the form, error texts, the next-page hook, the contact and campaign filters, the sign-in hook (Basic with the key and secret, the replaced refresh token kept and used next time), **Test source** (signed in, a refused refresh token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,300 contacts, lists, 40 tags, custom fields, 30 segments, 140 campaigns and their summaries, rotating refresh tokens and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,562 rows over 7 streams), new, changed and deleted contacts, a new and a sent campaign, and an incremental sync signed in with the kept refresh token (4 contacts and 2 campaigns; the rest read whole). 15 tests. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Constant Contact's own V3 API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Constant Contact account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
