# Changelog

## 0.1.0 (Dec 25 2026)

- First version: YouTrack source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads issues (incremental on the update time, through a YouTrack search query) and projects, users, work items and tags (full refresh) through the YouTrack REST API, signed in with a permanent token, on YouTrack Cloud or Server. Tested on recorded responses in the API's documented shape, not on a real account yet.
