# Changelog

## 0.1.0 (Dec 25 2026)

- First version: beehiiv source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads the subscriptions, posts (with their numbers), segments and custom fields of one publication (full refresh) through the beehiiv API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
