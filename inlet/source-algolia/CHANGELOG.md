# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Algolia source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads daily search counts per index and API logs (incremental) and indices, top searches of the last 30 days and the records of one chosen index (full refresh) through the Algolia Search API v1 and Analytics API v2, signed in with an application ID and API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
