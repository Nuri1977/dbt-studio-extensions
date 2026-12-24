# Changelog

## 0.1.0 (Dec 24 2026)

- First version: HiBob (Bob) source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads time off changes (incremental: the changes made since the last sync) and employees, people fields, who's out and tasks (full refresh) through the HiBob API v1, signed in as an API service user. Tested on recorded responses in the API's documented shape, not on a real account yet.
