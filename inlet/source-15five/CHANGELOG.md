# Changelog

## 0.1.0 (Dec 24 2026)

- First version: 15Five source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads check-ins (incremental on the creation time) and users, groups, High Fives and objectives (full refresh) through the 15Five public API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
