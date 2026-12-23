# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Close source for Rosetta Inlet, as a config file run by the core's connector engine, with a template hook that gathers custom fields into one JSON column. Reads leads (incremental on `date_updated`, read newest first), opportunities and tasks (incremental on `date_updated`), activities (incremental on `date_created`), and contacts, users, pipelines, lead statuses and opportunity statuses (full refresh) through REST API v1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
