# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Discourse source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads posts (incremental on the creation time, newest first, stopping at the start) and topics, categories, users, groups and tags (full refresh) through the Discourse API, signed in with an admin API key and user name, on any forum address. Tested on recorded responses in the API's documented shape, not on a real account yet.
