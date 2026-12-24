# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Opsgenie source for Rosetta Inlet, as a config file run by the core's connector engine. Reads alerts (incremental on `updated_at`, with an optional alert search query) and, if chosen, incidents (incremental on `updated_at`) and services, plus users, teams, team members, schedules, schedule rotations, escalations, integrations and heartbeats (full refresh) of an Opsgenie account through the Opsgenie REST API in the US or EU region, signed in with an API integration's key. Tested on recorded responses in the API's documented shape, not on a real account yet.
