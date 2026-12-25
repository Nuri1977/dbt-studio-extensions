# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Invoice Ninja source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads clients, invoices, quotes, payments, products and expenses (incremental on when they last changed) through the Invoice Ninja v5 API, on invoicing.co or your own server, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
