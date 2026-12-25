# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Buildkite source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads builds (incremental on the creation time) and pipelines, agents, clusters and teams (full refresh) through the Buildkite REST API v2, signed in with an API access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
