# Changelog

## 0.1.0 (Dec 24 2026)

- First version: AfterShip source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads trackings and their checkpoints (incremental on the tracking's update time) and couriers (full refresh) through the AfterShip Tracking API 2024-04, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
