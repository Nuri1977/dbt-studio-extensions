# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Smile.io source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads customers, points transactions and reward fulfillments (incremental on the update time) and points products (full refresh) through the Smile.io API v1, signed in with a private API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
