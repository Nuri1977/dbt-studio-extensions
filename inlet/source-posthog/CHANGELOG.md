# Changelog

## 0.1.0 (Dec 23 2026)

- First version: PostHog source for Rosetta Inlet, as a config file run by the core's connector engine, with hooks for its HogQL event query. Reads persons, cohorts, feature flags, insights, dashboards, annotations, experiments, surveys, actions and event definitions (full refresh) and events (incremental on `timestamp`, through HogQL queries in time windows with keyset paging) of a PostHog project on US Cloud, EU Cloud or a self-hosted PostHog, signed in with a personal API key. Tested on recorded responses in the API's documented shape, not on a real project yet.
