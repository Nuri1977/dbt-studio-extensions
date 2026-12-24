# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Shippo source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads shipments (incremental on the creation time), orders (incremental on the time placed), and transactions (labels), refunds and carrier accounts (full refresh) through the Shippo API, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
