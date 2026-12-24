# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Sanity source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads documents (incremental on the update time, each document whole as JSON) and assets and datasets (full refresh) with GROQ queries over the Sanity HTTP API, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
