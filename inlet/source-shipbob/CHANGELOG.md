# Changelog

## 0.1.0 (Dec 24 2026)

- First version: ShipBob source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads orders (incremental on the creation time, with a look-back) and products, inventory, fulfillment centers and channels (full refresh) through the ShipBob API 1.0, signed in with a personal access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
