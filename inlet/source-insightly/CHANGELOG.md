# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Insightly source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads contacts, organisations, opportunities, leads, projects and tasks (incremental on `updated_at`) and users (full refresh) of an Insightly CRM through the API v3.1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
