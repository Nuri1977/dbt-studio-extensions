# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Lattice source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads check-in updates (incremental on the creation time) and people, departments, goals, review cycles and feedback (full refresh) through the Lattice API v1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
