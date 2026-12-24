# Changelog

## 0.1.0 (Dec 24 2026)

- First version: LaunchDarkly source for Rosetta Inlet, as a config file run by the core's connector engine. Reads projects, environments, feature flags, each flag's state in each environment, segments, metrics, account members, teams, custom roles, webhooks and the audit log of a LaunchDarkly account. Through the LaunchDarkly REST API v2 (`https://<instance>/api/v2`). Tested on recorded responses in the API's documented shape, not on a real account yet.
