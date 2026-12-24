# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Namely source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employee profiles (incremental on the change time) and groups, group types and job titles (full refresh) through the Namely API v1, signed in with a personal access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
