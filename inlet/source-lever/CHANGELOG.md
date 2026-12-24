# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Lever source for Rosetta Inlet, as a config file run by the core's connector engine. Reads opportunities (incremental on `updated_at`, asked for with `updated_at_start`), postings, requisitions, users (deactivated ones too), stages, archive reasons, sources and tags (full refresh), and, if chosen (on by default), each opportunity's offers, interviews and feedback, through the Lever API v1 (production or sandbox), signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
