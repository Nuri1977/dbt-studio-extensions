# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Kit source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads subscribers of every state (incremental on when they joined) and tags, forms, sequences and broadcasts (full refresh) through the Kit API v4 (`https://api.kit.com/v4`), signed in with a v4 API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
