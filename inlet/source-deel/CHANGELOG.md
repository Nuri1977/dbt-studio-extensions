# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Deel source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads invoices (incremental on the issue time) and contracts, people, payments and legal entities (full refresh) through the Deel REST API v2, signed in with an API token, on production or a Deel sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
