# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Loop Returns source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads returns, their line items and their exchanges (incremental on the return's update time) through the Loop API v1 return list, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
