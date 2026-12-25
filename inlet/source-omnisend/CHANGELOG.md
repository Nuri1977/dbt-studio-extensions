# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Omnisend source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads contacts, campaigns, products and orders (full refresh) through the Omnisend REST API v3 (`https://api.omnisend.com/v3`), signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
