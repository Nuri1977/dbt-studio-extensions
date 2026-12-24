# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Wave source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook that reads GraphQL answers and their errors. Reads businesses, and for each business its invoices (incremental on `modifiedAt`) and customers, products and services, accounts and vendors (full refresh) through Wave's public GraphQL API, signed in with an access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
