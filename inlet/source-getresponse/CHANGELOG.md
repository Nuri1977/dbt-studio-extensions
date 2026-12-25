# Changelog

## 0.1.0 (Dec 25 2026)

- First version: GetResponse source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads contacts (incremental on the day they were added) and lists, newsletters, autoresponders and custom fields (full refresh) through the GetResponse API v3, signed in with an API key; GetResponse MAX works with its own API address and domain. Tested on recorded responses in the API's documented shape, not on a real account yet.
