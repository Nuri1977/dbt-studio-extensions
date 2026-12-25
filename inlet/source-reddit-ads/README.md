# Inlet source: Reddit Ads

A **Reddit Ads** source for [Rosetta Inlet](../core): reads the campaigns, ad groups and ads of a Reddit Ads account, and a daily report by campaign, through the **Reddit Ads API v3** (`https://ads-api.reddit.com/api/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Reddit's API documentation, in the shape it documents. This source has **not been run against a real Reddit account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-reddit-ads-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Reddit Ads**, and fill in the form.

## Signing in

1. **Client ID** and **Client secret**: of an app made at **reddit.com/prefs/apps** and approved for the Ads API.
2. **Refresh token**: from Reddit's OAuth flow for that app, with the `adsread` scope and `duration=permanent`.
3. **Ad account ID**: as in the Ads Manager address, such as `a2_abcd1234`.

The core trades the refresh token for an access token at `https://www.reddit.com/api/v1/access_token`, sending the app's ID and secret with Basic auth. **Test source** reads the ad account. The secret and the token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The ID of the app made at reddit.com/prefs/apps for the Reddit Ads API. |
| Client secret | required | Kept in Studio's keystore. The secret of that app. |
| Refresh token | required | Kept in Studio's keystore. A refresh token for the app with the adsread scope (from Reddit's OAuth flow with duration=permanent). |
| Ad account ID | required | The ad account's ID, as in the Ads Manager address (such as a2_abcd1234). |
| Start date | none | The first day of the report (YYYY-MM-DD). Empty for the last 90 days. |
| Look-back days | `3` | Each incremental sync reads the report again from this many days before the newest day read, as conversions come in late. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `campaigns` | `id` |  | Money in micro-units of the account's currency |
| `ad_groups` | `id` |  | Targeting as JSON |
| `ads` | `id` |  |  |
| `campaign_report_daily` | `date`, `campaign_id` | `date` | One row per campaign and day (GMT); spend, eCPM and CPC in micro-units |

Lists are read 100 to a page, following `next_url`. The report is asked for (`POST /reports`) in 30-day windows of whole days in GMT, from the start date (or the last 90 days) through today; each incremental sync asks again from the look-back days before the newest day read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
