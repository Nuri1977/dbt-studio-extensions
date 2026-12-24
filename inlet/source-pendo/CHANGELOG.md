# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Pendo source for Rosetta Inlet, as a config file run by the core's connector engine. Reads daily visitor activity (incremental on `day`) and guide events (incremental on `browser_time`) through the aggregation endpoint, and pages, features, guides, track types, visitors and accounts (full refresh), in every Pendo region, signed in with an integration key. Tested on recorded responses in the API's documented shape, not on a real subscription yet.
