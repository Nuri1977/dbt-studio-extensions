# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Instantly source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads emails (incremental on when they were added) and campaigns, leads and sending accounts (full refresh) through the Instantly API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
