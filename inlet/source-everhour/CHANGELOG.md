# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Everhour source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads team time records (incremental by day, reading the last days again) and projects, tasks, clients and team members (full refresh) through the Everhour API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
