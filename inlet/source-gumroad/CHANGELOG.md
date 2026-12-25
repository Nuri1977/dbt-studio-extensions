# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Gumroad source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads sales (incremental on the sale day) and products and the subscribers of each membership product (full refresh) through the Gumroad API v2, signed in with an access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
