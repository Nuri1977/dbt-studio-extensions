# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Squarespace source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads orders and transactions (incremental on the change time) and products, inventory and customer profiles (full refresh) through the Squarespace Commerce and Profiles APIs, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
