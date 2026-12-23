# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Sentry source for Rosetta Inlet, as a config file run by the core's connector engine. Reads issues, error events, projects, releases, teams, members and repositories of a Sentry organization (sentry.io, a region's address or a self-hosted Sentry) through the web API v0; issues incremental on `last_seen`, events on `date_created`, the rest full refresh. Tested on recorded responses in the API's documented shape, not on a real organization yet.
