# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Culture Amp source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employees (incremental on the change time) and employee demographics, performance cycles and each cycle's performance evaluations (full refresh) through the Culture Amp Public API v1, signed in with API credentials (client ID and secret) for one account. Tested on recorded responses in the API's documented shape, not on a real account yet.
