# Changelog

## 0.1.0 (Dec 24 2026)

- First version: EasyPost source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads shipments and trackers (incremental on the creation time) and addresses, refunds and batches (full refresh) through the EasyPost API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
