# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Fastly source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads daily stats per service and audit events (incremental on the day and the creation time) and services, TLS certificates and TLS domains (full refresh) through the Fastly API, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
