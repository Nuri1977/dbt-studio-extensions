# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Reddit Ads source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads campaigns, ad groups and ads (full refresh) and a daily report by campaign (incremental on the day, with a look-back) through the Reddit Ads API v3, signed in with an app's ID and secret and a refresh token. Tested on recorded responses in the API's documented shape, not on a real account yet.
