# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Zenefits (TriNet Zenefits) source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads vacation requests (incremental on the request time) and people, employments, departments, locations and vacation types (full refresh) through the Zenefits REST API, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
