# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Canny source for Rosetta Inlet, as a config file run by the core's connector engine with one template hook. Reads boards, categories, tags, posts, users, companies and changelog entries (full refresh) and comments and status changes (incremental on `created`) of a Canny account through the Canny API (v1 and v2), signed in with the secret API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
