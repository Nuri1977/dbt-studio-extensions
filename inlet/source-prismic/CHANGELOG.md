# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Prismic source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads published documents in every language (incremental on the last publication time, content as JSON) and refs and languages (full refresh) through the Prismic Document API v2, with an access token for private APIs. Tested on recorded responses in the API's documented shape, not on a real account yet.
