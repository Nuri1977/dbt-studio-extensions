# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Postmark source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads the server, message streams, templates and suppressions (full refresh) and outbound messages and bounces (incremental, one day at a time) of a Postmark server, signed in with a server API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
