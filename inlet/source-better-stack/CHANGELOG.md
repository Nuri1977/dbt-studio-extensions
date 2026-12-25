# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Better Stack source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads incidents (incremental on the start time) and monitors, heartbeats, monitor groups and status pages (full refresh) through the Better Stack Uptime API (v2, and v3 for incidents), signed in with a team's API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
