# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Kustomer source for Rosetta Inlet, as a config file run by the core's connector engine, with no hooks. Reads customers (incremental on `updatedAt`, in time windows, oldest first), conversations and messages (incremental on `updatedAt`, through Kustomer's search in time windows), and notes, companies, users, teams, queues and klasses (full refresh) through REST API v1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
