# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Teachable source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads transactions (incremental on when they were made) and courses, students and pricing plans (full refresh) through the Teachable Public API v1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
