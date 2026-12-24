# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Hubstaff source for Rosetta Inlet, as a config file run by the core's connector engine with hooks for the sign-in (a personal access token exchanged for access tokens, keeping any replaced refresh token) and for reading activities in windows. Reads organizations, members, users, projects, tasks, clients and teams (full refresh) and activities and daily activities (incremental) of a Hubstaff account through the Hubstaff API v2. Tested on recorded responses in the API's documented shape, not on a real account yet.
