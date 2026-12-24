# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Grafana source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the organization, dashboards, folders, library panels and annotations of a Grafana Cloud stack or self-hosted Grafana and, with an Admin service account, its users, teams, data sources, service accounts, alert rules, contact points and mute timings. Through the Grafana HTTP API (`<your Grafana address>/api`). Tested on recorded responses in the API's documented shape, not on a real Grafana yet.
