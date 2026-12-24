# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Freshservice source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads tickets, problems and changes (incremental on `updated_at`) and requesters, agents, groups, departments and assets (full refresh) of a Freshservice service desk through the API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
