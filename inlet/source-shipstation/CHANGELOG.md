# Changelog

## 0.1.0 (Dec 24 2026)

- First version: ShipStation source for Rosetta Inlet, as a config file run by the core's connector engine, with two small hooks for ShipStation's Pacific times. Reads orders (incremental on the modify time) and shipments (incremental on the creation time), and stores, carriers and warehouses (full refresh) through the ShipStation API v1, signed in with an API key and secret. Tested on recorded responses in the API's documented shape, not on a real account yet.
