# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Dialpad source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads calls (incremental on `date_started`) and users, offices, departments, call centers, numbers and contacts (full refresh) of a Dialpad company through the API v2, signed in with a company API key. Tested on recorded responses in the API's documented shape, not on a real company yet.
