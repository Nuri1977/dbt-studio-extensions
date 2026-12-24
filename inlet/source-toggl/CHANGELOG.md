# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Toggl Track source for Rosetta Inlet, as a config file run by the core's connector engine with one read hook. Reads the user, organizations, workspaces, workspace users, groups, clients and tags (full refresh), projects and tasks (incremental on `at`) and time entries of whole workspaces through the Reports API (incremental on `start`) of a Toggl Track account through the Track API v9 and Reports API v3, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
