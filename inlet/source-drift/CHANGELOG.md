# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Drift source for Rosetta Inlet, as a config file run by the core's connector engine, with read hooks for messages and contacts, which Drift lists one conversation or one contact at a time. Reads conversations (incremental on `updated_at`, read newest first), messages (incremental on `created_at`), the contacts of those conversations (incremental on their newest conversation's time), and accounts, users, teams, playbooks and booked meetings (full refresh) through Drift's REST API, signed in with an app's access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
