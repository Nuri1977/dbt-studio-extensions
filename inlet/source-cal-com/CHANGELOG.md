# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Cal.com source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads bookings (incremental on the update time) and event types, schedules, teams and webhooks (full refresh) through the Cal.com API v2, signed in with an API key, on Cal.com or a self-hosted Cal.com. Tested on recorded responses in the API's documented shape, not on a real account yet.
