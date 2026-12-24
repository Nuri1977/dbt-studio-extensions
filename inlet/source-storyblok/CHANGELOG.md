# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Storyblok source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads stories (incremental on the update time) and components, assets, datasources and tags (full refresh) through the Storyblok Management API v1 in any region, signed in with a personal access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
