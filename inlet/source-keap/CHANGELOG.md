# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Keap source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads contacts and orders (incremental on their last update) and companies, opportunities, products and tags (full refresh) of a Keap account through the REST API v1, signed in with a Personal Access Token or Service Account Key. Tested on recorded responses in the API's documented shape, not on a real account yet.
