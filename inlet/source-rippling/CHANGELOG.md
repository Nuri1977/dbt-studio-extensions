# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Rippling source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads leave requests (incremental on the change time) and employees (terminated ones too), departments, teams, levels and work locations (full refresh) through the Rippling Platform API, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
