# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Contentful source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the space, locales, content types and their fields, and tags (full refresh), entries and assets (incremental on `sys.updatedAt`) and, if chosen, taxonomy concepts of a Contentful environment through the Content Delivery API or the Content Preview API, in the US or EU data region, signed in with an API key's access token. Tested on recorded responses in the API's documented shape, not on a real space yet.
