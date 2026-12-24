# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Avalara AvaTax source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads companies, and for each company its transactions (incremental on `modifiedDate`), customers, items and nexus (full refresh) through the AvaTax REST API v2, signed in with an account ID and license key, in production or the sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
