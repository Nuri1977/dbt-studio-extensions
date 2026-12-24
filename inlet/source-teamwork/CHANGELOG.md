# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Teamwork.com source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads projects, tasks and time entries (incremental on `updated_at`) and milestones, people and companies (full refresh) of a Teamwork site through the Projects API v3, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real site yet.
