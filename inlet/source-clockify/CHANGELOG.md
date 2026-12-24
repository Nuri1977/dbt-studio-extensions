# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Clockify source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads the user, workspaces, users, user groups, clients, projects, tasks and tags (full refresh) and each user's time entries (incremental on `start`) of a Clockify account through the Clockify API v1, on the global server or a regional one, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
