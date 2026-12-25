# Inlet source: Matomo

Reads the websites, goals and visit log of a [Matomo](https://matomo.org) instance, on premise or Matomo Cloud, and each website's daily visits, page URLs and referrers, into a warehouse, through Matomo's Reporting API (`<your Matomo>/index.php?module=API`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Matomo's API documentation, in the shape it documents. This source has **not been run against a real Matomo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-matomo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Matomo**, and fill in the form.

## Signing in

1. **Matomo address**: the address you open Matomo at, such as `https://analytics.example.com` or `https://example.matomo.cloud`.
2. **Auth token**: in Matomo, **Administration → Personal → Security → Auth tokens**, create a token for a user with view access to the websites. Every request is a POST with the token in its body, as Matomo asks, so the token never appears in an address or a server log.

**Test source** lists the websites the token can view. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Matomo address | required | The address you open Matomo at, such as https://analytics.example.com or https://example.matomo.cloud. |
| Auth token | required | Kept in Studio's keystore. A personal security token: in Matomo, Administration → Personal → Security → Auth tokens, create a token for a user with view access to the websites. It is sent in the body of a POST, never in the address. |
| Website IDs | none | Only these websites, as IDs with commas (such as 1,3). Empty for every website the token can view. |
| Start date | none | The first day of numbers and visits to read (YYYY-MM-DD). Empty for the last 30 days. |
| Days to read again | `2` | Each sync reads this many days of daily numbers before the last one again, as Matomo can archive a day again. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `sites` | `idsite` |  | Kept to the Website IDs setting when it is filled in |
| `goals` | `idsite`, `idgoal` |  |  |
| `daily_visits` | `idsite`, `date` | `date` | One row per website and day, in the website's time zone |
| `daily_page_urls` | `idsite`, `date`, `label` | `date` | One row per website, day and page URL (a flat report) |
| `daily_referrers` | `idsite`, `date`, `referer_type`, `label` | `date` | One row per website, day, referrer type and referrer |
| `visits` | `idsite`, `id_visit` | `last_action_timestamp` | The visit log; the actions of each visit as JSON |

The daily streams ask for a range of days at once (`period=day`), from the start date (or the last day read, less the days to read again) to today. The visit log asks for visits whose last action is after the last one read, 100 at a time. Matomo answers an error with HTTP 200; the hooks turn it into a failed sync with Matomo's message.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
