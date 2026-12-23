# Changelog

## 0.1.0 (Dec 23 2026)

- First version: New Relic source for Rosetta Inlet, as a config file run by the core's connector engine with a few hooks. Reads accounts, entities, dashboards, synthetic monitors, alert policies, NRQL alert conditions, authentication domains and users (full refresh), and issues and incidents (incremental on `updatedAt`, read a week of `timeWindow` at a time) of a New Relic account through NerdGraph, New Relic's GraphQL API (US or EU region), signed in with a user key. Tested on recorded responses in the API's documented shape, not on a real account yet.
