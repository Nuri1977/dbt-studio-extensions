# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Recruitee source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads candidates and their placements (incremental on when the candidate last changed) and offers and departments (full refresh) through the Recruitee API, signed in with a personal API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
