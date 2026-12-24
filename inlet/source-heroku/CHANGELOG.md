# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Heroku source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads releases (incremental on the creation time) and apps, dynos, add-ons, pipelines and teams (full refresh) through the Heroku Platform API (version 3), signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
