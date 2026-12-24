# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Pleo source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employees, tag groups, tags, export jobs and the items of each export job (full refresh) through Pleo's Employees, Tags and Export APIs, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
