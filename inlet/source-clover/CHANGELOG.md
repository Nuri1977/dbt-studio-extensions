# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Clover source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads orders, payments and customers (incremental on the change time) and refunds, items, categories and employees (full refresh) through the Clover REST API, signed in with an API token, in North America, Europe, Latin America or the sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
