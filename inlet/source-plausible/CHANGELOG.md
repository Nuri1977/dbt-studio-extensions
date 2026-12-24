# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Plausible Analytics source for Rosetta Inlet, as a config file run by the core's connector engine. Reads daily stats and daily breakdowns by page, entry page, exit page, source, referrer, UTM campaign, country, device, browser, operating system and goal through the Stats API v2 (incremental by day, reading the last few days again), and the site, its goals and custom properties through the read-only Sites API, on Plausible Cloud or a self-hosted Plausible, signed in with a Stats API key. Tested on recorded responses in the API's documented shape, not on a real site yet.
