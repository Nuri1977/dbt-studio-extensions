# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Mailgun source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads domains, bounces, unsubscribes, complaints and mailing lists (full refresh) and each domain's events (incremental on `timestamp`) of a Mailgun account in the US or EU region, signed in with a private API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
