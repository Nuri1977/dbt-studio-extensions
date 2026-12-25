# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Judge.me source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads reviews (incremental on the update time) and products and the shop's details (full refresh) through the Judge.me API v1, signed in with the shop's private API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
