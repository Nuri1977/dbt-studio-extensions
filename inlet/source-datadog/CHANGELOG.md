# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Datadog source for Rosetta Inlet, as a config file run by the core's connector engine. Reads monitors, dashboards, synthetic tests, SLOs, downtimes, incidents, users, roles, teams and hosts (full refresh), events (incremental on `timestamp`, with an optional event search query) and, if chosen, Audit Trail events (incremental on `timestamp`, at most 89 days back) of a Datadog organization through the Datadog API v1 and v2 on any Datadog site, signed in with an API key and an application key. Tested on recorded responses in the API's documented shape, not on a real organization yet.
