# Changelog

## 0.1.0 (Dec 25 2026)

- First version: WordPress source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads posts and pages (incremental on the change time) and comments, categories, tags, users and media (full refresh) through the WordPress REST API, signed in with an application password. Tested on recorded responses in the API's documented shape, not on a real account yet.
