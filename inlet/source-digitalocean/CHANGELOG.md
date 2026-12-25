# Changelog

## 0.1.0 (Dec 24 2026)

- First version: DigitalOcean source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads actions (incremental on the start time) and droplets, volumes, managed databases, apps, domains and projects (full refresh) through the DigitalOcean API v2, signed in with a personal access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
