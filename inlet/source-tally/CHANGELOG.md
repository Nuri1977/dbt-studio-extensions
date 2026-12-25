# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Tally source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads forms and workspaces (full refresh) and each form's submissions (incremental on the submission time) through the Tally API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
