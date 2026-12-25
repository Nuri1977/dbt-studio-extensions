# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Ghost source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads published posts and pages (incremental on the update time) and tags, authors and tiers (full refresh) through the Ghost Content API, with a Content API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
