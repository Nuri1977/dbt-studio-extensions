# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Personio source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads people and attendance periods (incremental on the change time) and each person's employments, absence periods and absence types (full refresh) through the Personio API v2, signed in with API credentials (client ID and secret). Tested on recorded responses in the API's documented shape, not on a real account yet.
