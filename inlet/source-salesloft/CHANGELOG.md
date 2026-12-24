# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Salesloft source for Rosetta Inlet, as a config file run by the core's connector engine. Reads people, accounts, cadences, cadence memberships, calls, emails and notes (incremental on `updated_at`), and users, steps and person stages (full refresh) through REST API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
