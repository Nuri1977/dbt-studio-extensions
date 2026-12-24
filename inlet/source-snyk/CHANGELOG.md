# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Snyk source for Rosetta Inlet, as a config file run by the core's connector engine. Reads organizations, groups, projects, targets, issues, organization memberships and container images of the Snyk organizations an API token can read. Through the Snyk REST API (`https://api.snyk.io/rest`, or the EU and AU hosts). Tested on recorded responses in the API's documented shape, not on a real tenant yet.
