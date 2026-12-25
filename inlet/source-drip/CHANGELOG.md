# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Drip source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads subscribers of every status (incremental on when they joined) and email series campaigns, single-email campaigns and workflows (full refresh) through the Drip REST API v2 (`https://api.getdrip.com/v2`), signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
