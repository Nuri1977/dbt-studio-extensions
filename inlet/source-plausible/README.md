# Inlet source: Plausible

A **Plausible Analytics** source for [Rosetta Inlet](../core): reads a site's daily visitors, visits, pageviews, bounce rate and visit length, broken down by page, entry and exit page, source, referrer, UTM campaign, country, device, browser, operating system and goal, through Plausible's **Stats API v2** (`POST /api/v2/query`), and the site's settings, goals and custom properties through the read-only **Sites API** (`/api/v1/sites`), on Plausible Cloud or a self-hosted Plausible Community Edition.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Plausible's API docs, in the shape they document. This source has **not been run against a real Plausible site yet**, and not yet in the desktop app. Plausible marks the Stats API v2 as beta, so its answers may still change.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-plausible-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Plausible**, and fill in the form.

## Signing in

Plausible's APIs take an API key as a Bearer token.

1. In Plausible, open **Account settings → API keys → New API key**, and pick **Stats API**.
2. Copy the key; Plausible shows it only once.
3. The **site** is its domain as Plausible lists it, like `example.com` (an address such as `https://example.com/` is cut to the domain).

The Stats API is part of Plausible's Business plan and above (and every self-hosted Plausible). A Stats API key can also read a site's settings, goals and custom properties through the Sites API; switch **Read the site's settings and goals** off if your key is refused there.

**Test source** asks for the site's visitors over the last 30 days, which checks the key, the site and the address. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Stats API key | required | Kept in Studio's keystore. |
| Site | required | The site's domain, like `example.com`. |
| Plausible address | `https://plausible.io` | Change it for a self-hosted Plausible. |
| Start date | none | Read stats from this day (YYYY-MM-DD). Empty for the last 90 days. |
| Days to read again | `3` | Each incremental sync reads this many days before the last day read again, since today's numbers grow during the day. |
| Days per query | `31` | Stats are asked for this many days at a time. |
| Read the site's settings and goals | on | Adds the `site`, `goals` and `custom_properties` streams. |

## Streams

| Stream | Asked for | Key | Sync |
|---|---|---|---|
| `site` (if chosen) | `GET /api/v1/sites/:site_id` | `domain` | Full refresh |
| `goals` (if chosen) | `GET /api/v1/sites/goals` | `id` | Full refresh |
| `custom_properties` (if chosen) | `GET /api/v1/sites/custom-props` | `property` | Full refresh |
| `daily_stats` | `time:day`; visitors, visits, pageviews, views per visit, bounce rate, visit duration, events | `date` | Incremental by day |
| `pages` | `time:day`, `event:page`; visitors, visits, pageviews, events | `date`, `page` | Incremental by day |
| `entry_pages` | `time:day`, `visit:entry_page`; visitors, visits, bounce rate, visit duration | `date`, `entry_page` | Incremental by day |
| `exit_pages` | `time:day`, `visit:exit_page`; visitors, visits | `date`, `exit_page` | Incremental by day |
| `sources` | `time:day`, `visit:source`; visitors, visits, bounce rate, visit duration | `date`, `source` | Incremental by day |
| `referrers` | `time:day`, `visit:source`, `visit:referrer`; as sources | `date`, `source`, `referrer` | Incremental by day |
| `utm_campaigns` | `time:day`, `visit:utm_source`, `visit:utm_medium`, `visit:utm_campaign`; as sources | `date`, the three | Incremental by day |
| `countries` | `time:day`, `visit:country`, `visit:country_name`; as sources | `date`, `country`, `country_name` | Incremental by day |
| `devices` | `time:day`, `visit:device`; as sources | `date`, `device` | Incremental by day |
| `browsers` | `time:day`, `visit:browser`; as sources | `date`, `browser` | Incremental by day |
| `operating_systems` | `time:day`, `visit:os`; as sources | `date`, `os` | Incremental by day |
| `goal_conversions` | `time:day`, `event:goal`; visitors, events, conversion rate | `date`, `goal` | Incremental by day |

- **Stats** are asked for in windows of **Days per query** (`date_range: [first day, last day]`), from the start date (or 90 days back) to today, then on each incremental sync from **Days to read again** days before the last day read. Rows read again replace the earlier ones (keyed by day and dimensions), so today's growing numbers end up right. Days are in the site's own time zone, as Plausible reports them.
- Each query asks for a stable order (`order_by` the day, then each dimension) and pages with `pagination` (`limit` 10,000, `offset`), so a busy site's pages over a month are read in several pages without gaps.
- Plausible does not allow session metrics (bounce rate, views per visit, visit duration) with page or goal dimensions, so `pages` and `goal_conversions` leave them out. A day with no visits has no row.
- A dimension value Plausible leaves empty is written as `(none)`, since it is part of the key.
- Plausible allows 600 queries an hour per key by default: each stats stream is one query per window (more for a busy site's pages), so a first sync of a year with 31-day windows is about 160 queries.
- Rate limits (HTTP 429) are retried with a growing wait.
- Left out for now: custom properties as dimensions (`event:props:*`), regions and cities, browser and OS versions, hourly stats, funnels, imported data and filters. Ask for what you need.

## Tests

- `npm test`: the config has no problems, the address and site settings, settings problems, the key and error text, the Sites API choice, each stats stream's query (by day, a stable order, no session metrics with event dimensions, a column per metric), windows into day ranges, rows by position with `(none)` for missing values, **Test source** (signed in, wrong key, a site the key cannot see), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 120 days of stats over 400 pages, 20 entry and exit pages, 8 sources, 15 referrers, 6 UTM campaigns, 25 countries, 3 devices, 6 browsers, 5 operating systems and 4 goals, plus 130 goals and 3 custom properties, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync of 100 days (about 45,000 rows over 15 streams; pages in 31-day windows of about 11,000 rows, read 10,000 at a time), grown numbers for today and a new page, and an incremental sync (the last 4 days of every stats stream). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Plausible's own API docs, in the shape they document; it was not captured from a real site.
- **Not tested against a real Plausible site yet**, and not yet run in the desktop app. The least certain parts are the exact shape of v2 answers (Plausible's v2 page shows requests, not answers) and the `pagination` field. See [TESTING.md](../../TESTING.md) to test it.
