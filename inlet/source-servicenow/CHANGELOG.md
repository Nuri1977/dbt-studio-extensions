# Changelog

## 0.1.0 (Dec 24 2026)

- First version: ServiceNow source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads incidents, problems, change requests, requested items, users and groups of a ServiceNow instance through the Table API, all incremental on `sys_updated_on`, signed in with a user name and password. Tested on recorded responses in the API's documented shape, not on a real instance yet.
