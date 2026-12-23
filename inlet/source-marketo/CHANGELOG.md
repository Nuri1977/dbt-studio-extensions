# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Marketo source for Rosetta Inlet, as a config file run by the core's connector engine, with a sign-in hook and read hooks. Reads leads (incremental on `updated_at`, by bulk lead export in windows of at most 31 days), activities (incremental on `activity_date`, from a paging token, up to ten activity types per request), programs, smart campaigns and emails (incremental on `updated_at`, through the Asset API's update window), and activity types, static lists, static list members and email templates (full refresh) of an Adobe Marketo Engage instance through the Marketo REST API, signed in as a LaunchPoint custom service (client credentials). Errors inside HTTP 200 answers are turned into errors; rate limits and expired tokens are handled. Tested on recorded responses in the API's documented shape, not on a real instance yet.
