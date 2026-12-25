# Changelog

## 0.1.0 (Dec 24 2026)

- First version: UptimeRobot source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads monitor logs, the up and down events (incremental on the event time), and monitors, alert contacts, maintenance windows and status pages (full refresh) through the UptimeRobot API v2, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
