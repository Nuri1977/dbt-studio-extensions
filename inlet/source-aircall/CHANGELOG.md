# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Aircall source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads calls (incremental on `started_at`, a week at a time) and users, numbers, teams, contacts and tags (full refresh) of an Aircall account through the API v1, signed in with an API ID and token. Tested on recorded responses in the API's documented shape, not on a real account yet.
