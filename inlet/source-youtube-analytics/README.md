# Inlet source: YouTube Analytics

A **YouTube Analytics** source for [Rosetta Inlet](../core): reads your YouTube channel, its videos and daily reports of views, watch time and engagement (by channel, video, country, traffic source, playback location, device and audience) through the YouTube Analytics API v2 (`https://youtubeanalytics.googleapis.com/v2/reports`) and the YouTube Data API v3 (`https://youtube.googleapis.com/youtube/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the APIs with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-youtube-analytics-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → YouTube Analytics**, and fill in the form.

## Signing in

An OAuth refresh token from the channel's owner, which the source swaps for an access token at `https://oauth2.googleapis.com/token` and renews when it runs out. A **service account cannot be used**: it cannot own or manage a YouTube channel, and the reports are only given to the channel's owner (or a manager of a brand account).

1. In a Google Cloud project (console.cloud.google.com), turn on the **YouTube Analytics API** and the **YouTube Data API v3** (APIs & Services → Library).
2. Under **APIs & Services → Credentials**, create an **OAuth client ID** (Web application or Desktop app), and set up the consent screen.
3. Sign in as the channel's owner (for a brand account, pick the channel when Google asks) and grant the scopes `https://www.googleapis.com/auth/yt-analytics.readonly` and `https://www.googleapis.com/auth/youtube.readonly`, with offline access, to get a refresh token (for example with Google's OAuth 2.0 Playground and your own client).
4. Paste the client ID, client secret and refresh token into the form.

The client secret and refresh token are kept in Studio's keystore. While the consent screen is in testing, Google ends refresh tokens after seven days; publish the app (or keep it internal to a Workspace) for a lasting token.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | Of an OAuth client in a Google Cloud project with both YouTube APIs turned on. |
| Client secret | required | The same client's secret. Kept in Studio's keystore. |
| Refresh token | required | From the channel's owner, with the scopes `yt-analytics.readonly` and `youtube.readonly`. Not a service account. Kept in Studio's keystore. |
| Start date | 90 days ago | Reports from this day (YYYY-MM-DD). Reports read one day at a time (videos, countries, audience) send one request a day. |
| Look back (days) | 3 | On an incremental sync, this many days of reports are read again, because YouTube keeps settling the numbers of the last few days. |

## Streams

| Stream | Source | Key | Incremental cursor |
|---|---|---|---|
| `channels` | Data API `channels?mine=true` | `id` | full refresh |
| `videos` | Data API `playlistItems` of the uploads playlist, then `videos` | `id` | full refresh |
| `channel_daily` | report: `day` | `date` | `date` |
| `video_daily` | report: `video`, one day a request | `date`, `video_id` | `date` |
| `country_daily` | report: `country`, one day a request | `date`, `country` | `date` |
| `traffic_source_daily` | report: `day,insightTrafficSourceType` | `date`, `traffic_source_type` | `date` |
| `playback_location_daily` | report: `day,insightPlaybackLocationType` | `date`, `playback_location_type` | `date` |
| `device_daily` | report: `day,deviceType,operatingSystem` | `date`, `device_type`, `operating_system` | `date` |
| `demographics_daily` | report: `ageGroup,gender` (`viewerPercentage`), one day a request | `date`, `age_group`, `gender` | `date` |

- Every report is for the signed-in channel (`ids=channel==MINE`). Reports with a `day` dimension are asked for 30 days at a time; YouTube does not allow `day` with the `video`, `country` or `ageGroup,gender` reports, so those are asked for one day at a time (`startDate` = `endDate`) and the day is taken from the request.
- The video report is YouTube's top-videos report: sorted by views, at most 200 rows a page; more pages are asked for with `startIndex`, as for every report.
- Report answers are tables (`columnHeaders` and `rows`); the hook in `hooks.js` turns each row into named columns. YouTube leaves out the most recent days until their data is settled, so the reports are incremental by day with a lookback.
- The `videos` stream reads the uploads playlist (50 a page) and then the details of those videos (50 IDs a request); a channel without uploads gives no videos. `duration_seconds` is the ISO 8601 duration in seconds; counts from the Data API (text in its answers) are numbers.
- Rate limits (HTTP 429, or 403 `rateLimitExceeded`) are waited out and retried. A spent daily quota (403 `quotaExceeded`) stops the sync with Google's message.
- Not read yet: revenue and ad metrics (they need the `yt-analytics-monetary.readonly` scope and a monetized channel), playlists and playlist reports, subscribed-status and Shorts breakdowns, content owner reports, and the bulk reports of the YouTube Reporting API.

## Tests

- `npm test`: the config has no problems, the hooks, row mapping, request windows and paging, sign-in, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: a token endpoint, the Data API with one channel and 64 videos (two playlist pages), and the Analytics API with 59 settled days of reports, and one 403 `rateLimitExceeded`) through the Inlet core into a DuckDB warehouse: check, a refused refresh token, discover, a first sync (5,788 rows over 9 streams), one more settled day, late views and a new video, and an incremental sync (552 rows: 5 days of each report, 3 of them read again for the lookback). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Google's own API references, in the shape they document; it was not captured from a real channel.
- **Not tested against a real YouTube channel yet**, and not yet run in the desktop app. A run with a real channel may show fields, limits or behaviour the recorded data does not (in particular which dimension and metric combinations YouTube accepts, and whether the top-videos report pages past 200 rows). See [TESTING.md](../../TESTING.md) to test it.
