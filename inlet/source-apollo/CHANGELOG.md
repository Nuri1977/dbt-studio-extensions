# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Apollo source for Rosetta Inlet, as a config file run by the core's connector engine. Reads contacts (incremental on `updated_at`, read newest first), calls if chosen (incremental on `start_time`), and accounts, deals, sequences, tasks, users, email accounts, lists and stages (full refresh) through Apollo's REST API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
