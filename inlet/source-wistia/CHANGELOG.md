# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Wistia source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads viewing events (incremental on when they came) and medias and projects (full refresh) through the Wistia Data API (`https://api.wistia.com/v1`), signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
