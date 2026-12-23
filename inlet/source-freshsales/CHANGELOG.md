# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Freshsales (Freshworks CRM) source for Rosetta Inlet, as a config file run by the core's connector engine. Reads contacts, accounts and deals through saved views (incremental on `updated_at`, read newest change first), sales activities, tasks and appointments (full refresh), and users, deal pipelines, deal stages and the saved views themselves, through the Freshsales REST API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
